import type { Env } from './types';
import { dispatch } from './control/dispatch';
import { reconcile } from './control/reconcile';
import { buildMarts } from './marts/run';
import { one, run, now } from './db/client';
import { log } from './util';
import { cleanup } from './control/cleanup';
export async function scheduled(env: Env) {
  const operations = [
    ['reconcile', () => reconcile(env)],
    ['dispatch', () => dispatch(env)],
    ['marts', () => buildMarts(env)],
    ['cleanup', () => cleanup(env)],
  ] as const;
  for (const [name, work] of operations)
    try {
      await work();
    } catch (error) {
      log('cron.failed', { component: name, error: String(error).slice(0, 500) });
    }
  if (!env.ALERT_WEBHOOK_URL) return;
  try {
    const today = now().slice(0, 10);
    const row = await one<{ count: number }>(
      env.DB,
      "SELECT count(*) AS count FROM control_pipeline_state WHERE blocked_reason IS NOT NULL AND blocked_reason NOT LIKE 'waiting_for_source:%'",
    );
    const alert =
      row?.count &&
      (await run(env.DB, 'INSERT OR IGNORE INTO control_alerts(day,sent_at) VALUES(?,?)', [
        today,
        now(),
      ]))
        ? row
        : null;
    if (alert) {
      const response = await fetch(env.ALERT_WEBHOOK_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          text: `Sellerinfra has ${alert.count} blocked jobs. Check /api/sync/status.`,
        }),
        signal: AbortSignal.timeout(10000),
      });
      await response.body?.cancel();
      if (!response.ok) await run(env.DB, 'DELETE FROM control_alerts WHERE day=?', [today]);
    }
  } catch {
    log('alert.failed');
  }
}
