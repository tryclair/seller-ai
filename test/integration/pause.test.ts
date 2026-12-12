import { beforeEach, describe, it, expect } from 'vitest';
import { env as bindings } from 'cloudflare:test';
import { fakeEnv, resetDB, insertAccount, activeRun, sampleAccount } from '../helpers';
import { all, one, run } from '../../src/db/client';
import { dispatch, seedJobs } from '../../src/control/dispatch';
import { syncNow } from '../../src/api/requests';
import { pausedSince, setPaused } from '../../src/control/pause';
describe('pause all syncing and Sync now', () => {
  const env = fakeEnv(bindings.DB);
  const job = 'ads_sp_campaign';
  const runs = () => all<{ job: string }>(env.DB, 'SELECT job FROM control_runs');
  beforeEach(async () => {
    await resetDB(env);
    await run(env.DB, 'DELETE FROM control_schedule_pause');
    await insertAccount(env);
    env.REPORT_RUN = {
      create: async () => ({}),
      get: async () => ({ status: async () => ({ status: 'queued' }) }),
    } as unknown as typeof env.REPORT_RUN;
    await seedJobs(env);
    await run(env.DB, 'UPDATE control_pipeline_state SET next_due_at=?', [
      new Date(Date.now() - 60000).toISOString(),
    ]);
  });
  it('starts no scheduled work while paused, but runs a sync someone asked for', async () => {
    await setPaused(env.DB, true);
    expect(await pausedSince(env.DB)).not.toBeNull();
    await dispatch(env);
    expect(await runs()).toEqual([]);
    await syncNow(env, { accountId: sampleAccount.id, job });
    await dispatch(env);
    expect(await runs()).toEqual([{ job }]);
  });
  it('resumes the schedule when unpaused', async () => {
    await setPaused(env.DB, true);
    await setPaused(env.DB, false);
    expect(await pausedSince(env.DB)).toBeNull();
    await dispatch(env);
    expect((await runs()).length).toBeGreaterThan(0);
  });
  it('syncs every ready report of the account when no job is given', async () => {
    await setPaused(env.DB, true);
    await activeRun(env, job);
    const started = (await syncNow(env, { accountId: sampleAccount.id })) as {
      work: { job: string }[];
    };
    const jobs = started.work.map((w) => w.job);
    expect(jobs).not.toContain(job);
    expect(jobs.length).toBeGreaterThan(1);
  });
  it('refuses a report that is already syncing or needs a fix, and retries a capped one', async () => {
    await activeRun(env, job);
    await expect(syncNow(env, { accountId: sampleAccount.id, job })).rejects.toThrow(
      'already syncing',
    );
    await run(
      env.DB,
      "UPDATE control_pipeline_state SET active_run_id=NULL,blocked_reason='needs_reauth' WHERE job=?",
      [job],
    );
    await expect(syncNow(env, { accountId: sampleAccount.id, job })).rejects.toThrow('needs a fix');
    await run(
      env.DB,
      "UPDATE control_pipeline_state SET blocked_reason='repeated_failure' WHERE job=?",
      [job],
    );
    await syncNow(env, { accountId: sampleAccount.id, job });
    expect(
      await one(env.DB, 'SELECT blocked_reason FROM control_pipeline_state WHERE job=?', [job]),
    ).toEqual({ blocked_reason: null });
  });
});
