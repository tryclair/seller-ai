import type { Env } from '../types';
import { run } from '../db/client';
export async function cleanup(env: Env) {
  const db = env.DB,
    cutoff = new Date(Date.now() - 86400000).toISOString();
  const rows = await run(
    db,
    `DELETE FROM staging_rows WHERE rowid IN (
   SELECT s.rowid FROM staging_rows s JOIN control_runs r ON r.id=s.run_id
   WHERE r.status IN ('ok','failed','blocked','cancelled') AND r.finished_at<? LIMIT 10000)`,
    [cutoff],
  );
  await run(
    db,
    `DELETE FROM staging_parts WHERE rowid IN (
   SELECT s.rowid FROM staging_parts s JOIN control_runs r ON r.id=s.run_id
   WHERE r.status IN ('ok','failed','blocked','cancelled') AND r.finished_at<?
   AND NOT EXISTS(SELECT 1 FROM staging_rows x WHERE x.run_id=s.run_id) LIMIT 1000)`,
    [cutoff],
  );
  await run(db, 'DELETE FROM control_ui_tokens WHERE expires_at<?', [new Date().toISOString()]);
  return { rows };
}
