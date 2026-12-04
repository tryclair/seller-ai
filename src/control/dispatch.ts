import { all, run as exec, list, now } from '../db/client';
import { parseRun } from '../db/control';
import type { Env, Run } from '../types';
import { REPORT_JOBS } from '../registry';
import { claim, type WorkItem } from './claims';
import { AppError } from '../errors';
import { log } from '../util';
import { pausedSince } from './pause';
export async function seedJobs(env: Env) {
  const db = env.DB;
  const jobs = REPORT_JOBS.map((j) => ({
    name: j.name,
    kind: j.accountKind,
    enabled: j.provider !== 'keepa' || !!env.KEEPA_API_KEY ? 1 : 0,
    blocked: j.blockedReason ?? null,
  }));
  await exec(
    db,
    `INSERT OR IGNORE INTO control_pipeline_state(account_id,job,enabled,blocked_reason)
    SELECT a.id,j.value->>'$.name',j.value->>'$.enabled',j.value->>'$.blocked' FROM control_accounts a,json_each(?) j
    WHERE a.status='active' AND a.kind=j.value->>'$.kind'`,
    [JSON.stringify(jobs)],
  );
  // A Keepa key added after setup turns its job on without a manual step.
  if (env.KEEPA_API_KEY)
    await exec(
      db,
      'UPDATE control_pipeline_state SET enabled=1,next_due_at=? WHERE enabled=0 AND job IN (SELECT value FROM json_each(?))',
      [now(), list(REPORT_JOBS.filter((j) => j.provider === 'keepa').map((j) => j.name))],
    );
  // Dependency blocks are rechecked, not treated as permanent failures.
  await exec(
    db,
    "UPDATE control_pipeline_state SET blocked_reason=NULL WHERE blocked_reason LIKE 'waiting_for_source:%' AND active_run_id IS NULL",
  );
}
export async function launch(env: Env, r: Run) {
  try {
    await env.REPORT_RUN.create({ id: r.id, params: { runId: r.id } });
  } catch (error) {
    try {
      const instance = await env.REPORT_RUN.get(r.id);
      await instance.status();
    } catch {
      throw error;
    }
  }
}
export async function dispatch(env: Env) {
  await seedJobs(env);
  const db = env.DB,
    ready: Run[] = [];
  const requests = await all<{ id: string; work_items: string }>(
    db,
    "SELECT id,work_items FROM control_requests WHERE EXISTS(SELECT 1 FROM json_each(work_items) WHERE value->>'$.state'='pending') ORDER BY created_at LIMIT 50",
  );
  for (const request of requests) {
    const items = JSON.parse(request.work_items) as WorkItem[];
    for (let i = 0; i < items.length; i++) {
      const item = items[i]!;
      if (item.state !== 'pending') continue;
      let r: Run | null = null;
      try {
        r = await claim(db, env, item.accountId, item.job, item, request.id);
      } catch (error) {
        if (!(error instanceof AppError) || error.retryable) throw error;
        await exec(
          db,
          'UPDATE control_requests SET work_items=json_set(work_items,?,?,?,?) WHERE id=?',
          [`$[${i}].state`, 'blocked', `$[${i}].errorCode`, error.code, request.id],
        );
      }
      if (r) {
        if (r.status === 'queued') ready.push(r);
        await exec(
          db,
          'UPDATE control_requests SET work_items=json_set(work_items,?,?,?,?) WHERE id=?',
          [`$[${i}].state`, 'dispatched', `$[${i}].runId`, r.id, request.id],
        );
      }
    }
  }
  // A pause stops only the schedule; syncs someone asked for (above) still run.
  const due = (await pausedSince(db))
    ? []
    : await all<{ account_id: string; job: string }>(
        db,
        'SELECT account_id,job FROM control_pipeline_state WHERE enabled=1 AND blocked_reason IS NULL AND active_run_id IS NULL AND next_due_at<=? ORDER BY next_due_at,account_id,job LIMIT 100',
        [now()],
      );
  for (const item of due) {
    const r = await claim(db, env, item.account_id, item.job);
    if (r) ready.push(r);
  }
  const queued = await all(
    db,
    "SELECT * FROM control_runs WHERE status='queued' AND available_at<=? ORDER BY queued_at LIMIT 100",
    [now()],
  );
  ready.push(...queued.map(parseRun));
  const unique = [...new Map(ready.map((r) => [r.id, r])).values()];
  // One Workflow binding allows 100 creates/sec. Leave headroom for API starts.
  for (const r of unique.slice(0, 80))
    try {
      await launch(env, r);
    } catch {
      log('launch.pending', { runId: r.id, job: r.job });
    }
  return { queued: unique.length };
}
