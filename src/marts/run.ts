import { all, batch, stmt, run, list, now } from '../db/client';
import type { Env } from '../types';
import { MART_SQL } from './sql';
import { id } from '../util';
import { safeError } from '../errors';
// One batch per account rebuilds the dirty orders. D1 runs it as one transaction.
export async function buildMarts(env: Env) {
  const db = env.DB;
  const accounts = await all<{ account_id: string }>(
    db,
    'SELECT DISTINCT account_id FROM control_mart_queue WHERE due_at<=? LIMIT 10',
    [now()],
  );
  for (const { account_id } of accounts)
    try {
      const dirty = await all<{ order_id: string; dirty_version: number }>(
        db,
        'SELECT order_id,dirty_version FROM control_mart_queue WHERE account_id=? ORDER BY due_at LIMIT 100',
        [account_id],
      );
      if (!dirty.length) continue;
      const orders = list(dirty.map((x) => x.order_id));
      const sources = await all(
        db,
        "SELECT job,min(source_captured_at) AS source_captured_at,max(source_generation) AS generation FROM control_partitions WHERE account_id=? AND job IN ('sp_orders','sp_returns','sp_settlements') AND status='published' GROUP BY job",
        [account_id],
      );
      const buildId = id('mart'),
        at = now();
      await batch(db, [
        ...['fees', 'final_fees', 'orders', 'returns_clean'].map((name) =>
          stmt(
            db,
            `DELETE FROM ${name} WHERE account_id=? AND order_id IN (SELECT value FROM json_each(?))`,
            [account_id, orders],
          ),
        ),
        ...Object.values(MART_SQL).map((sql) => stmt(db, sql, [account_id, orders])),
        stmt(
          db,
          'INSERT INTO control_mart_state(account_id,order_id,build_id,built_at,source_versions) SELECT ?,value,?,?,? FROM json_each(?) WHERE true ON CONFLICT(account_id,order_id) DO UPDATE SET build_id=excluded.build_id,built_at=excluded.built_at,source_versions=excluded.source_versions',
          [account_id, buildId, at, JSON.stringify(sources), orders],
        ),
        stmt(
          db,
          "DELETE FROM control_mart_queue WHERE account_id=? AND EXISTS(SELECT 1 FROM json_each(?) j WHERE j.value->>'$.o'=order_id AND j.value->>'$.v'=dirty_version)",
          [account_id, JSON.stringify(dirty.map((x) => ({ o: x.order_id, v: x.dirty_version })))],
        ),
      ]);
    } catch (error) {
      await run(db, 'UPDATE control_mart_queue SET last_error=?,due_at=? WHERE account_id=?', [
        safeError(error).message,
        new Date(Date.now() + 300000).toISOString(),
        account_id,
      ]);
    }
}
