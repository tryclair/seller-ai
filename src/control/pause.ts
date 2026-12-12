import { one, run, now, type DB } from '../db/client';
// While the owner has paused syncing, the cron starts no scheduled work. Syncs someone asks for
// (the Data page's Sync now, the API) still run. Resuming lets overdue reports catch up.
export async function pausedSince(db: DB): Promise<string | null> {
  const row = await one<{ paused_at: string }>(
    db,
    'SELECT paused_at FROM control_schedule_pause WHERE id=1',
  );
  return row?.paused_at ?? null;
}
export async function setPaused(db: DB, paused: boolean) {
  if (paused)
    await run(db, 'INSERT OR IGNORE INTO control_schedule_pause(id,paused_at) VALUES(1,?)', [
      now(),
    ]);
  else await run(db, 'DELETE FROM control_schedule_pause WHERE id=1');
  return { pausedSince: await pausedSince(db) };
}
