import { beforeEach, describe, it, expect } from 'vitest';
import { env as bindings } from 'cloudflare:test';
import { fakeEnv, resetDB, insertAccount, sampleAccount, staged } from '../helpers';
import { one, run, list } from '../../src/db/client';
import { claim } from '../../src/control/claims';
import { publish } from '../../src/load/publish';
import { getJob } from '../../src/registry';
import { floorDate, readyEnd, addDays } from '../../src/planner/windows';
describe('one-day refresh cycle', () => {
  const env = fakeEnv(bindings.DB);
  beforeEach(async () => {
    await resetDB(env);
    await insertAccount(env, sampleAccount.id, 'seller');
  });
  it('refreshes all seven recent days with fixed dates and stops until the next daily time', async () => {
    const job = getJob('sp_sales_traffic'),
      now = new Date().toISOString(),
      floor = floorDate(job, now, sampleAccount.source_timezone),
      end = readyEnd(job, now, sampleAccount.source_timezone);
    await run(
      env.DB,
      'INSERT INTO control_pipeline_state(account_id,job,coverage_start) VALUES(?,?,?)',
      [sampleAccount.id, job.name, floor],
    );
    const days: string[] = [];
    for (let d = floor; d < end; d = addDays(d, 1)) days.push(d);
    await run(
      env.DB,
      "INSERT INTO control_partitions(account_id,job,partition_key,status,source_generation,row_count,is_empty) SELECT ?,?,value,'published',0,0,1 FROM json_each(?)",
      [sampleAccount.id, job.name, list(days)],
    );
    const windows: string[] = [];
    let asOf: string | undefined;
    for (let i = 0; i < 7; i++) {
      const r = await claim(env.DB, env, sampleAccount.id, job.name);
      expect(r).not.toBeNull();
      expect(r!.plan.refreshCycle).toBe(true);
      expect(r!.plan.window.end).toBe(addDays(r!.plan.window.start, 1));
      asOf ??= r!.plan.asOf;
      expect(r!.plan.asOf).toBe(asOf);
      expect(r!.plan.target).toBe(end);
      windows.push(r!.plan.window.start);
      await publish(env, r!, await staged(env, r!, []), 'windows/refresh/' + r!.id);
    }
    expect(windows).toEqual(Array.from({ length: 7 }, (_, i) => addDays(end, i - 7)));
    const state = await one<{
      refresh_next: string | null;
      refresh_as_of: string | null;
      next_due_at: string;
    }>(env.DB, 'SELECT refresh_next,refresh_as_of,next_due_at FROM control_pipeline_state');
    expect(state!.refresh_next).toBeNull();
    expect(state!.refresh_as_of).toBeNull();
    expect(+new Date(state!.next_due_at)).toBeGreaterThan(Date.now());
    expect(await claim(env.DB, env, sampleAccount.id, job.name)).toBeNull();
  });
});
