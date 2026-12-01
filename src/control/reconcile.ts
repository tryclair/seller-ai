import { all, one } from '../db/client';
import { parseRun } from '../db/control';
import type { Env } from '../types';
import { failRun } from './claims';
import { AppError } from '../errors';
export async function reconcile(env: Env) {
  const db = env.DB;
  const runs = await all(
    db,
    "SELECT * FROM control_runs WHERE status IN ('queued','running','waiting') AND coalesce(heartbeat_at,queued_at)<? ORDER BY queued_at LIMIT 100",
    [new Date(Date.now() - 600000).toISOString()],
  );
  for (const row of runs) {
    let state;
    try {
      state = await (await env.REPORT_RUN.get(String(row.id))).status();
    } catch {
      continue;
    }
    if (['errored', 'terminated', 'complete'].includes(state.status)) {
      const current = await one(db, 'SELECT published_result FROM control_runs WHERE id=?', [
        row.id,
      ]);
      if (current?.published_result) continue;
      await failRun(
        db,
        parseRun(row),
        new AppError('workflow_stopped', 'Workflow stopped before publication.', 503, true),
      );
    }
  }
}
