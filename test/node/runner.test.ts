import { describe, it, expect } from 'vitest';
import { NodeSql } from '../../src/platform/node/sql';
import { migrate } from '../../src/platform/node/migrate';
import { NodeRunner, ms, backoff } from '../../src/platform/node/runner';
import type { Steps } from '../../src/platform/types';

const setup = async (
  fn: (runId: string, steps: Steps) => Promise<unknown>,
  clock = { t: 1e12 },
) => {
  const db = new NodeSql(':memory:');
  await migrate(db, 'migrations');
  const waits: number[] = [];
  const runner = new NodeRunner(db, fn, {
    clock: () => clock.t,
    wait: async (n) => void waits.push(n),
    leaseMs: 60_000,
  });
  const drive = async () => {
    await runner.tick();
    await runner.idle();
  };
  return { db, runner, drive, waits, clock };
};
describe('Node runner', () => {
  it('parses Workflows durations and backoff', () => {
    expect(ms('1 second')).toBe(1000);
    expect(ms('2 minutes')).toBe(120_000);
    expect(ms('15 minutes')).toBe(900_000);
    expect(ms(250)).toBe(250);
    expect(backoff({ limit: 5, delay: '10 seconds', backoff: 'exponential' }, 2)).toBe(40_000);
    expect(backoff({ limit: 5, delay: '10 seconds', backoff: 'linear' }, 2)).toBe(30_000);
    expect(backoff({ limit: 5, delay: '10 seconds' }, 2)).toBe(10_000);
  });
  it('runs to complete, reusing saved steps on replay', async () => {
    const calls: string[] = [];
    const { runner, drive, clock } = await setup(async (runId, step) => {
      const a = await step.do('a', {}, async () => (calls.push('a'), 1));
      await step.sleep('nap', '2 minutes');
      const b = await step.do('b', {}, async () => (calls.push('b'), a + 1));
      return { runId, b };
    });
    await runner.create({ id: 'r1', params: { runId: 'run_1' } });
    await drive();
    expect((await (await runner.get('r1')).status()).status).toBe('waiting');
    await drive();
    expect(calls).toEqual(['a']);
    clock.t += 120_000;
    await drive();
    const s = await (await runner.get('r1')).status();
    expect(s).toMatchObject({ status: 'complete', output: { runId: 'run_1', b: 2 } });
    expect(calls).toEqual(['a', 'b']);
  });
  it('retries a step with backoff, then fails the run', async () => {
    let tries = 0;
    const { runner, drive, waits } = await setup(async (_id, step) =>
      step.do(
        'flaky',
        { retries: { limit: 2, delay: '1 second', backoff: 'exponential' } },
        async () => {
          tries++;
          throw new Error('nope');
        },
      ),
    );
    await runner.create({ id: 'r2', params: { runId: 'x' } });
    await drive();
    expect(tries).toBe(3);
    expect(waits).toEqual([1000, 2000]);
    expect(await (await runner.get('r2')).status()).toMatchObject({
      status: 'errored',
      error: { message: 'nope' },
    });
  });
  it('counts a timeout as a failure', async () => {
    const { runner, drive } = await setup(async (_id, step) =>
      step.do('slow', { timeout: 20 }, () => new Promise((r) => setTimeout(r, 1000))),
    );
    await runner.create({ id: 'r3', params: { runId: 'x' } });
    await drive();
    expect((await (await runner.get('r3')).status()).status).toBe('errored');
  });
  it('picks up a run whose lease ran out (the process died mid-step)', async () => {
    const clock = { t: 1e12 };
    const { db, runner, drive } = await setup(
      async (_id, step) => step.do('s', {}, async () => 'done'),
      clock,
    );
    await runner.create({ id: 'r4', params: { runId: 'x' } });
    // Another process leased it and died.
    await db
      .prepare(
        "UPDATE platform_runs SET status='running',lease_owner='dead',lease_until=? WHERE id='r4'",
      )
      .bind(new Date(clock.t + 60_000).toISOString())
      .run();
    await drive();
    expect((await (await runner.get('r4')).status()).status).toBe('running');
    clock.t += 61_000;
    await drive();
    expect((await (await runner.get('r4')).status()).status).toBe('complete');
  });
  it('never lets two runners share a run', async () => {
    let active = 0,
      most = 0,
      runs = 0;
    const work = async (_id: string, step: Steps) =>
      step.do('w', {}, async () => {
        runs++;
        active++;
        most = Math.max(most, active);
        await new Promise((r) => setTimeout(r, 20));
        active--;
        return 1;
      });
    const { db, runner } = await setup(work);
    const second = new NodeRunner(db, work, { clock: () => 1e12, leaseMs: 60_000 });
    await runner.create({ id: 'r5', params: { runId: 'x' } });
    await Promise.all([runner.tick(), second.tick()]);
    await Promise.all([runner.idle(), second.idle()]);
    expect(runs).toBe(1);
    expect(most).toBe(1);
  });
  it('refuses a duplicate id and reports unknown ids', async () => {
    const { runner } = await setup(async () => 1);
    await runner.create({ id: 'r6', params: { runId: 'x' } });
    await expect(runner.create({ id: 'r6', params: { runId: 'x' } })).rejects.toThrow(
      /already_exists/,
    );
    await expect(runner.get('nope')).rejects.toThrow(/not_found/);
  });
});
