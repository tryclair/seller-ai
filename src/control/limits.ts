import type { DB } from '../db/client';
import { one, run, now } from '../db/client';
// One permit per scope and operation. The conditional update is atomic in D1.
export async function apiPermit(
  db: DB,
  scope: string,
  operation: string,
  pacingMs: number,
): Promise<number> {
  const at = now();
  await run(
    db,
    'INSERT OR IGNORE INTO control_api_budgets(scope_key,operation,next_allowed_at,pacing_ms) VALUES(?,?,?,?)',
    [scope, operation, at, pacingMs],
  );
  const granted = await run(
    db,
    'UPDATE control_api_budgets SET next_allowed_at=?,pacing_ms=? WHERE scope_key=? AND operation=? AND next_allowed_at<=?',
    [new Date(Date.now() + pacingMs).toISOString(), pacingMs, scope, operation, at],
  );
  if (granted) return 0;
  const row = await one<{ next_allowed_at: string }>(
    db,
    'SELECT next_allowed_at FROM control_api_budgets WHERE scope_key=? AND operation=?',
    [scope, operation],
  );
  return Math.max(1, Math.ceil((+new Date(row!.next_allowed_at) - Date.now()) / 1000));
}
