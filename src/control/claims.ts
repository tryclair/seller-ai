import type { DB } from '../db/client';
import { all, batch, fence, one, run as exec, stmt, list, now as isoNow } from '../db/client';
import { account, run } from '../db/control';
import type { Env, Plan, Run } from '../types';
import { getJob } from '../registry';
import { addDays, chooseWindow, floorDate, nextScheduled, partitionKeys } from '../planner/windows';
import { canonical, id } from '../util';
import { AppError, safeError } from '../errors';
export interface WorkItem {
  accountId: string;
  job: string;
  mode?: Plan['mode'];
  window?: { start: string; end: string };
  retryOf?: string;
  manifest?: string;
  frozenPlan?: Plan;
  workId?: string;
  state?: string;
  runId?: string;
}
const ACTIVE = "status IN ('queued','running','waiting')";
// Reads first, then one fenced batch. The fence re-checks ownership and the admission limits
// inside the transaction, so a lost race returns null instead of a second owner.
export async function claim(
  db: DB,
  env: Pick<Env, 'MAX_ACTIVE_RUNS' | 'MAX_ACCOUNT_RUNS' | 'KEEPA_API_KEY'>,
  accountId: string,
  jobName: string,
  item?: WorkItem,
  requestId?: string,
): Promise<Run | null> {
  const a = await account(db, accountId),
    job = getJob(jobName);
  if (a.kind !== job.accountKind)
    throw new AppError('wrong_job', 'Job does not apply to this account.');
  const state = await one(db, 'SELECT * FROM control_pipeline_state WHERE account_id=? AND job=?', [
    a.id,
    job.name,
  ]);
  if (item && requestId) {
    const existing = await one(
      db,
      'SELECT * FROM control_runs WHERE request_id=? AND request_item=?',
      [requestId, item.workId ?? jobName],
    );
    if (existing) return run(db, String(existing.id));
  }
  if (!state || a.status !== 'active' || !state.enabled) return null;
  if (state.active_run_id) {
    const existing = await run(db, String(state.active_run_id));
    if (
      item &&
      requestId &&
      (existing as Run & { work_key?: string }).work_key !==
        `${requestId}:${item.workId ?? jobName}`
    )
      return null;
    return existing;
  }
  if ((state.blocked_reason || job.blockedReason) && !item?.retryOf) return null;
  if (job.name === 'ext_product_details' && !env.KEEPA_API_KEY) return null;
  const limits = {
    total: Number(env.MAX_ACTIVE_RUNS ?? 50),
    account: Number(env.MAX_ACCOUNT_RUNS ?? 4),
  };
  const count = (await one<{ total: number; account: number }>(
    db,
    `SELECT count(*) AS total,coalesce(sum(account_id=?),0) AS account FROM control_runs WHERE ${ACTIVE}`,
    [a.id],
  ))!;
  if (count.total >= limits.total || count.account >= limits.account) return null;
  const now = isoNow();
  if (!item && state.next_due_at && String(state.next_due_at) > now) return null;
  for (const dep of job.dependencies)
    if (
      !(await one(
        db,
        "SELECT 1 FROM control_partitions WHERE account_id=? AND job=? AND status='published' LIMIT 1",
        [a.id, dep],
      ))
    ) {
      await exec(
        db,
        'UPDATE control_pipeline_state SET blocked_reason=?,next_due_at=? WHERE account_id=? AND job=?',
        ['waiting_for_source:' + dep, new Date(Date.now() + 60000).toISOString(), a.id, job.name],
      );
      return null;
    }
  let previous = item?.retryOf ? await run(db, item.retryOf) : undefined;
  if (!previous && !item) {
    const last = await one(
      db,
      'SELECT * FROM control_runs WHERE account_id=? AND job=? ORDER BY queued_at DESC LIMIT 1',
      [a.id, job.name],
    );
    if (last?.status === 'failed' && last.retryable && Number(last.attempt_number) < 3)
      previous = await run(db, String(last.id));
  }
  if (
    previous &&
    (previous.account_id !== a.id ||
      previous.job !== job.name ||
      !['failed', 'blocked', 'cancelled'].includes(previous.status))
  )
    throw new AppError('invalid_retry', 'Only a terminal attempt of this job can retry.', 409);
  const covered = new Set(
    (
      await all<{ partition_key: string }>(
        db,
        'SELECT partition_key FROM control_partitions WHERE account_id=? AND job=?',
        [a.id, job.name],
      )
    ).map((r) => r.partition_key.replace(/^scan:/, '')),
  );
  const choice = chooseWindow(
    job,
    now,
    a.source_timezone,
    covered,
    (state.coverage_start as string | null) ?? undefined,
  );
  if (!choice && !previous) return null;
  const generation = String(
    (await one<{ value: number }>(
      db,
      'UPDATE control_generation SET value=value+1 WHERE id=1 RETURNING value',
    ))!.value,
  );
  const ongoingCycle = !item && !previous && state.refresh_next;
  const newCycle =
    !item &&
    !previous &&
    !ongoingCycle &&
    choice?.mode === 'refresh' &&
    choice.target !== choice.window.end;
  const cycleWindow = ongoingCycle
    ? {
        start: state.refresh_next as string,
        end: [
          state.refresh_target as string,
          addDays(state.refresh_next as string, job.windowDays),
        ].sort()[0] as string,
      }
    : undefined;
  const plan: Plan = previous
    ? previous.plan
    : (item?.frozenPlan ?? {
        version: 1,
        jobVersion: job.version,
        mode: ongoingCycle ? 'refresh' : (item?.mode ?? choice!.mode),
        window: cycleWindow ?? item?.window ?? choice!.window,
        asOf: ongoingCycle ? new Date(state.refresh_as_of as string).toISOString() : now,
        timezone: a.source_timezone,
        generation,
        target: ongoingCycle
          ? (state.refresh_target as string)
          : newCycle
            ? choice!.target!
            : (item?.window?.end ?? choice!.window.end),
        partitionKind: job.partitionKind,
        ...(ongoingCycle || newCycle ? { refreshCycle: true } : {}),
        ...(item?.manifest ? { replayManifest: item.manifest } : {}),
      });
  if (
    job.partitionKind === 'day' &&
    job.windowDays === 1 &&
    plan.window.end !==
      new Date(+new Date(plan.window.start + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10)
  )
    throw new AppError('invalid_window', 'This report requires exactly one day.');
  const workKey = previous
    ? String((previous as Run & { work_key: string }).work_key)
    : requestId
      ? `${requestId}:${item?.workId ?? job.name}`
      : `schedule:${a.id}:${job.name}:${canonical(plan.window)}:${state.next_due_at ?? now}`;
  const attempt = Number(
      (await one<{ n: number }>(
        db,
        'SELECT coalesce(max(attempt_number),0)+1 AS n FROM control_runs WHERE work_key=?',
        [workKey],
      ))!.n,
    ),
    runId = id('run'),
    claimVersion = Number(state.claim_version) + 1;
  const statements = [
    fence(
      db,
      `EXISTS(SELECT 1 FROM control_pipeline_state WHERE account_id=? AND job=? AND active_run_id IS NULL AND claim_version=?)
   AND (SELECT count(*) FROM control_runs WHERE ${ACTIVE})<? AND (SELECT count(*) FROM control_runs WHERE account_id=? AND ${ACTIVE})<?`,
      [a.id, job.name, state.claim_version, limits.total, a.id, limits.account],
    ),
    stmt(
      db,
      "INSERT INTO control_runs(id,account_id,job,work_key,attempt_number,request_id,root_run_id,retry_of,plan,status,claim_version,request_item,queued_at,available_at) VALUES(?,?,?,?,?,?,?,?,?,'queued',?,?,?,?)",
      [
        runId,
        a.id,
        job.name,
        workKey,
        attempt,
        requestId ?? null,
        previous?.root_run_id ?? null,
        previous?.id ?? null,
        JSON.stringify(plan),
        claimVersion,
        requestId ? (item?.workId ?? jobName) : null,
        now,
        now,
      ],
    ),
    stmt(
      db,
      'UPDATE control_pipeline_state SET active_run_id=?,claim_version=?,coverage_start=coalesce(coverage_start,?),blocked_reason=NULL WHERE account_id=? AND job=?',
      [
        runId,
        claimVersion,
        job.partitionKind === 'snapshot' || job.partitionKind === 'entity'
          ? null
          : floorDate(job, now, a.source_timezone),
        a.id,
        job.name,
      ],
    ),
  ];
  if (newCycle)
    statements.push(
      stmt(
        db,
        'UPDATE control_pipeline_state SET refresh_next=?,refresh_target=?,refresh_as_of=? WHERE account_id=? AND job=?',
        [plan.window.start, plan.target, plan.asOf, a.id, job.name],
      ),
    );
  if (choice?.gaps.length)
    statements.push(
      stmt(
        db,
        "INSERT OR IGNORE INTO control_partitions(account_id,job,partition_key,status,reason) SELECT ?,?,value,'unavailable','Amazon history limit passed' FROM json_each(?)",
        [a.id, job.name, list(choice.gaps)],
      ),
    );
  try {
    await batch(db, statements);
  } catch (error) {
    if (error instanceof AppError && error.code === 'stale_claim') return null;
    throw error;
  }
  return {
    id: runId,
    account_id: a.id,
    job: job.name,
    work_key: workKey,
    plan,
    root_run_id: previous?.root_run_id ?? runId,
    claim_version: claimVersion,
    status: 'queued',
    attempt_number: attempt,
  } as Run;
}
export async function failRun(db: DB, r: Run, error: unknown) {
  const safe = safeError(error),
    job = getJob(r.job);
  const p = await one(db, 'SELECT * FROM control_pipeline_state WHERE account_id=? AND job=?', [
    r.account_id,
    r.job,
  ]);
  const latest = await run(db, r.id);
  if (
    latest.status === 'ok' ||
    p?.active_run_id !== r.id ||
    Number(p.claim_version) !== Number(r.claim_version)
  )
    return;
  const a = await account(db, r.account_id),
    skipCancelled = safe.code === 'source_cancelled' && r.attempt_number >= 3,
    blocked = !safe.retryable,
    now = isoNow();
  let skipped: string[] = [];
  if (skipCancelled) {
    const keys = partitionKeys(job, r.plan.window);
    const known = new Set(
      (
        await all<{ partition_key: string }>(
          db,
          'SELECT partition_key FROM control_partitions WHERE account_id=? AND job=? AND partition_key IN (SELECT value FROM json_each(?))',
          [r.account_id, r.job, list(keys)],
        )
      ).map((x) => x.partition_key),
    );
    skipped = keys.filter((k) => !known.has(k));
  }
  const next =
    skipped.length > 0
      ? now
      : blocked
        ? null
        : r.attempt_number < 3
          ? new Date(Date.now() + 60000).toISOString()
          : nextScheduled(job, now, a.source_timezone);
  const statements = [
    fence(
      db,
      'EXISTS(SELECT 1 FROM control_pipeline_state WHERE account_id=? AND job=? AND active_run_id=? AND claim_version=?)',
      [r.account_id, r.job, r.id, r.claim_version],
    ),
  ];
  if (skipped.length)
    statements.push(
      stmt(
        db,
        "INSERT OR IGNORE INTO control_partitions(account_id,job,partition_key,window_start,window_end,status,reason) SELECT ?,?,value,?,?,'unavailable','Amazon cancelled this report after three attempts. No empty result was assumed.' FROM json_each(?)",
        [r.account_id, r.job, r.plan.window.start, r.plan.window.end, list(skipped)],
      ),
    );
  statements.push(
    stmt(
      db,
      'UPDATE control_runs SET status=?,error_code=?,error=?,retryable=?,finished_at=? WHERE id=?',
      [blocked ? 'blocked' : 'failed', safe.code, safe.message, safe.retryable ? 1 : 0, now, r.id],
    ),
    stmt(
      db,
      'UPDATE control_pipeline_state SET active_run_id=NULL,next_due_at=?,blocked_reason=?,last_error=? WHERE account_id=? AND job=?',
      [next, blocked ? safe.code : null, safe.message, r.account_id, r.job],
    ),
  );
  try {
    await batch(db, statements);
  } catch (error) {
    if (!(error instanceof AppError && error.code === 'stale_claim')) throw error;
  }
}
