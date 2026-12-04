import { z } from 'zod';
import type { Env, Plan } from '../types';
import { all, one, run as exec, list } from '../db/client';
import { account, run } from '../db/control';
import { AppError } from '../errors';
import { getJob, REPORT_JOBS } from '../registry';
import { canonical, sha256, id } from '../util';
import type { WorkItem } from '../control/claims';
import { readManifest } from '../load/archive';
import type { WindowArchive } from '../workflows/service';
import { Temporal } from '@js-temporal/polyfill';
import { partitionKeys, floorDate, readyEnd } from '../planner/windows';
export async function requestKey(request: Request) {
  const key = request.headers.get('Idempotency-Key');
  if (!key || key.length > 200)
    throw new AppError('idempotency_required', 'Supply an Idempotency-Key header.');
  return key;
}
interface SavedRequest {
  id: string;
  idempotency_key: string;
  body_hash: string;
  method: string;
  path: string;
  work_items: WorkItem[];
  safe_response: unknown;
  created_at: string;
}
async function findRequest(env: Env, key: string): Promise<SavedRequest | undefined> {
  const row = await one(env.DB, 'SELECT * FROM control_requests WHERE idempotency_key=?', [key]);
  return row && parseRequest(row);
}
export const parseRequest = (row: Record<string, unknown>): SavedRequest => ({
  ...(row as unknown as SavedRequest),
  work_items: JSON.parse(String(row.work_items ?? '[]')),
  safe_response: row.safe_response ? JSON.parse(String(row.safe_response)) : null,
});
export async function savedRequest(
  env: Env,
  key: string,
  method: string,
  path: string,
  body: unknown,
) {
  const hash = await sha256(canonical(body)),
    row = await findRequest(env, key);
  if (row && (row.body_hash !== hash || row.method !== method || row.path !== path))
    throw new AppError('idempotency_conflict', 'This key was used for a different request.', 409);
  return row;
}
export async function saveRequest(
  env: Env,
  key: string,
  method: string,
  path: string,
  body: unknown,
  items: WorkItem[],
  response?: unknown,
) {
  const hash = await sha256(canonical(body)),
    requestId = id('req'),
    safe = response ?? {
      requestId,
      work: items.map((i) => ({ accountId: i.accountId, job: i.job, state: 'pending' })),
    };
  await exec(
    env.DB,
    'INSERT OR IGNORE INTO control_requests(id,idempotency_key,body_hash,method,path,work_items,safe_response) VALUES(?,?,?,?,?,?,?)',
    [
      requestId,
      key,
      hash,
      method,
      path,
      JSON.stringify(items.map((i, index) => ({ ...i, workId: String(index), state: 'pending' }))),
      JSON.stringify(safe),
    ],
  );
  const row = (await findRequest(env, key))!;
  if (row.body_hash !== hash || row.method !== method || row.path !== path)
    throw new AppError('idempotency_conflict', 'This key was used for a different request.', 409);
  return row.safe_response;
}
const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((s) => {
    try {
      return Temporal.PlainDate.from(s).toString() === s;
    } catch {
      return false;
    }
  }, 'Use a real date.');
const window = z.object({ start: date, end: date }).strict();
export async function syncItems(env: Env, body: unknown): Promise<WorkItem[]> {
  const input = z
    .object({
      accountId: z.string(),
      jobs: z.array(z.string()).min(1).max(26).optional(),
      mode: z.enum(['sync', 'refresh']).default('sync'),
      window: window.optional(),
    })
    .strict()
    .parse(body);
  const a = await account(env.DB, input.accountId);
  if (a.status !== 'active') throw new AppError('account_blocked', 'Account is not active.', 409);
  const names = [
    ...new Set(
      input.jobs ??
        REPORT_JOBS.filter(
          (j) =>
            j.accountKind === a.kind &&
            !j.blockedReason &&
            (j.provider !== 'keepa' || env.KEEPA_API_KEY),
        ).map((j) => j.name),
    ),
  ];
  return names.map((name) => {
    const job = getJob(name);
    if (job.accountKind !== a.kind)
      throw new AppError('wrong_job', 'Job does not apply to this account.');
    if (job.blockedReason) throw new AppError('unverified_contract', job.blockedReason, 409);
    if (job.provider === 'keepa' && !env.KEEPA_API_KEY)
      throw new AppError('disabled', 'Keepa has no API key.', 409);
    if (input.window) {
      if (job.partitionKind === 'snapshot' || job.partitionKind === 'entity')
        throw new AppError('invalid_window', 'Current snapshots choose their own date.');
      const now = new Date().toISOString();
      if (input.window.start < floorDate(job, now, a.source_timezone))
        throw new AppError(
          'outside_history',
          'This window is outside the configured source history.',
          409,
        );
      if (input.window.end > readyEnd(job, now, a.source_timezone))
        throw new AppError('source_not_ready', 'This window is not ready yet.', 409);
      const days = Temporal.PlainDate.from(input.window.start).until(
        Temporal.PlainDate.from(input.window.end),
      ).days;
      if (days < 1 || days > job.windowDays)
        throw new AppError(
          'invalid_window',
          `Use between 1 and ${job.windowDays} days for ${name}.`,
        );
      if (
        job.partitionKind === 'week' &&
        (days !== 7 || Temporal.PlainDate.from(input.window.start).dayOfWeek !== 7)
      )
        throw new AppError('invalid_window', 'Weekly windows must run from Sunday to Sunday.');
    }
    return { accountId: a.id, job: name, mode: input.mode, window: input.window };
  });
}
export async function retryItem(env: Env, runId: string): Promise<WorkItem[]> {
  const r = await run(env.DB, runId);
  const row = await one<{ retryable: number }>(
    env.DB,
    'SELECT retryable FROM control_runs WHERE id=?',
    [r.id],
  );
  if (!['failed', 'blocked', 'cancelled'].includes(r.status) || !row!.retryable)
    throw new AppError('invalid_retry', 'Only a retryable terminal run can retry.', 409);
  return [{ accountId: r.account_id, job: r.job, retryOf: r.id }];
}
export async function replayItems(env: Env, body: unknown): Promise<WorkItem[]> {
  const { manifests } = z
    .object({ manifests: z.array(z.string().startsWith('windows/')).min(1).max(100) })
    .strict()
    .parse(body);
  const items: WorkItem[] = [];
  for (const key of manifests) {
    const saved = await readManifest<WindowArchive>(env.RAW, key);
    const job = getJob(saved.job);
    if (
      saved.version !== 1 ||
      !saved.publication?.complete ||
      saved.plan.jobVersion !== job.version
    )
      throw new AppError('invalid_manifest', 'Manifest does not match this parser version.', 409);
    if (job.blockedReason) throw new AppError('unverified_contract', job.blockedReason, 409);
    await account(env.DB, saved.accountId);
    const scopes =
      saved.publication.scopes ??
      (job.partitionKind === 'entity'
        ? saved.publication.inputKeys
        : partitionKeys(job, saved.plan.window));
    if (job.partitionKind === 'settlement' && !saved.publication.scopes)
      throw new AppError(
        'missing_scope',
        'Replay a settlement archive only when it saved its scopes.',
        409,
      );
    const newer = await one(
      env.DB,
      'SELECT 1 FROM control_partitions WHERE account_id=? AND job=? AND source_generation>? AND partition_key IN (SELECT value FROM json_each(?)) LIMIT 1',
      [saved.accountId, saved.job, Number(saved.plan.generation), list(scopes ?? [])],
    );
    if (newer)
      throw new AppError('stale_replay', 'A newer source version already owns this scope.', 409);
    items.push({
      accountId: saved.accountId,
      job: saved.job,
      mode: 'replay',
      manifest: key,
      frozenPlan: { ...saved.plan, mode: 'replay', replayManifest: key, refreshCycle: false },
    });
  }
  return items.sort((a, b) =>
    BigInt(a.frozenPlan!.generation) < BigInt(b.frozenPlan!.generation) ? -1 : 1,
  );
}

// Sync now, from the Data page: one report, or every report of the account when no job is given.
// It runs while scheduled syncs are paused, and a report paused after repeated failures gets one
// more attempt. Reports already syncing are skipped; one that needs a fix is refused.
export async function syncNow(env: Env, body: unknown) {
  const input = z
    .object({ accountId: z.string(), job: z.string().optional() })
    .strict()
    .parse(body);
  const a = await account(env.DB, input.accountId);
  const states = await all<{
    job: string;
    active_run_id: string | null;
    blocked_reason: string | null;
  }>(
    env.DB,
    'SELECT job,active_run_id,blocked_reason FROM control_pipeline_state WHERE account_id=? AND enabled=1',
    [a.id],
  );
  const ready = (s: (typeof states)[number]) =>
    !s.active_run_id && (!s.blocked_reason || s.blocked_reason === 'repeated_failure');
  let jobs: string[];
  if (input.job) {
    const state = states.find((s) => s.job === input.job);
    if (state?.active_run_id)
      throw new AppError('already_running', 'This report is already syncing.', 409);
    if (state?.blocked_reason && state.blocked_reason !== 'repeated_failure')
      throw new AppError('needs_attention', 'This report needs a fix before it can sync.', 409);
    jobs = [input.job];
  } else {
    jobs = states.filter(ready).map((s) => s.job);
    if (!jobs.length)
      throw new AppError('nothing_to_sync', 'Every report is already syncing or needs a fix.', 409);
  }
  const items = await syncItems(env, { accountId: a.id, jobs });
  await exec(
    env.DB,
    "UPDATE control_pipeline_state SET blocked_reason=NULL WHERE account_id=? AND job IN (SELECT value FROM json_each(?)) AND blocked_reason='repeated_failure' AND active_run_id IS NULL",
    [a.id, list(jobs)],
  );
  return saveRequest(env, id('ui'), 'POST', '/ui/api/sync', input, items);
}
