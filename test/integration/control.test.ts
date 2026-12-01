import { beforeEach, describe, it, expect, vi } from 'vitest';
import { env as bindings } from 'cloudflare:test';
import { fakeEnv, resetDB, insertAccount, activeRun, sampleAccount } from '../helpers';
import { one, run } from '../../src/db/client';
import { claim, failRun } from '../../src/control/claims';
import { seedJobs } from '../../src/control/dispatch';
import { AppError } from '../../src/errors';
import { reconcile } from '../../src/control/reconcile';
import { accessToken } from '../../src/auth/tokens';
import { encrypt } from '../../src/auth/crypto';
import { saveRequest } from '../../src/api/requests';
describe('control failures', () => {
  const env = fakeEnv(bindings.DB);
  beforeEach(async () => {
    await resetDB(env);
    await insertAccount(env);
  });
  it('reserves the account limit across different jobs under a race', async () => {
    const jobs = ['ads_sp_campaign', 'ads_sb_campaign', 'ads_sd_campaign'];
    for (const job of jobs)
      await run(env.DB, 'INSERT INTO control_pipeline_state(account_id,job) VALUES(?,?)', [
        sampleAccount.id,
        job,
      ]);
    const runs = await Promise.all(jobs.map((j) => claim(env.DB, env, sampleAccount.id, j)));
    expect(runs.filter(Boolean)).toHaveLength(2);
  });
  it('finds the same manual work after its run already committed', async () => {
    await saveRequest(env, 'commit-gap', 'POST', '/api/sync/run', {}, [
      { accountId: sampleAccount.id, job: 'ads_sp_campaign' },
    ]);
    const request = await one<{ id: string }>(
      env.DB,
      "SELECT id FROM control_requests WHERE idempotency_key='commit-gap'",
    );
    await run(
      env.DB,
      "INSERT INTO control_pipeline_state(account_id,job) VALUES(?,'ads_sp_campaign')",
      [sampleAccount.id],
    );
    const item = { accountId: sampleAccount.id, job: 'ads_sp_campaign', workId: '0' },
      first = await claim(env.DB, env, item.accountId, item.job, item, request!.id);
    await run(env.DB, "UPDATE control_runs SET status='ok',published_result='{}' WHERE id=?", [
      first!.id,
    ]);
    await run(env.DB, 'UPDATE control_pipeline_state SET active_run_id=NULL WHERE account_id=?', [
      sampleAccount.id,
    ]);
    const recovered = await claim(env.DB, env, item.accountId, item.job, item, request!.id);
    expect(recovered!.id).toBe(first!.id);
  });
  it('does not steal a sleeping Workflow and releases a stopped one', async () => {
    const r = await activeRun(env);
    await run(env.DB, 'UPDATE control_runs SET heartbeat_at=? WHERE id=?', [
      new Date(Date.now() - 86400000).toISOString(),
      r.id,
    ]);
    const active = async () =>
      (
        await one<{ active_run_id: string | null }>(
          env.DB,
          'SELECT active_run_id FROM control_pipeline_state',
        )
      )?.active_run_id;
    env.REPORT_RUN = {
      get: async () => ({ status: async () => ({ status: 'waiting' }) }),
    } as unknown as typeof env.REPORT_RUN;
    await reconcile(env);
    expect(await active()).toBe(r.id);
    env.REPORT_RUN = {
      get: async () => ({ status: async () => ({ status: 'errored' }) }),
    } as unknown as typeof env.REPORT_RUN;
    await reconcile(env);
    expect(await active()).toBeNull();
  });
  it('records a cancelled source as a gap after its retry budget, so backfill can move on', async () => {
    const r = await activeRun(env);
    r.attempt_number = 3;
    await failRun(env.DB, r, new AppError('source_cancelled', 'Source cancelled.', 502, true));
    const gap = await one(env.DB, 'SELECT status,is_empty FROM control_partitions');
    expect(gap).toEqual({ status: 'unavailable', is_empty: null });
  });
  it('does not let an old token failure block new credentials', async () => {
    const encrypted = await encrypt('old-refresh', env.TOKEN_ENC_KEY);
    await run(env.DB, 'UPDATE control_accounts SET refresh_token_enc=? WHERE id=?', [
      encrypted,
      sampleAccount.id,
    ]);
    Object.assign(env, { LWA_CLIENT_ID: 'app', LWA_CLIENT_SECRET: 'secret' });
    vi.stubGlobal('fetch', async () => {
      await run(env.DB, 'UPDATE control_accounts SET credentials_version=2 WHERE id=?', [
        sampleAccount.id,
      ]);
      return Response.json({ error: 'invalid_grant' }, { status: 400 });
    });
    try {
      await expect(accessToken(env, sampleAccount.id)).rejects.toThrow();
      expect(
        (await one<{ status: string }>(env.DB, 'SELECT status FROM control_accounts'))?.status,
      ).toBe('active');
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('claims a snapshot job, whose refresh plan has no target date', async () => {
    await seedJobs(env);
    const r = await claim(env.DB, env, sampleAccount.id, 'ads_portfolio');
    expect(r).not.toBeNull();
    expect(r!.plan.partitionKind).toBe('snapshot');
    expect(
      (await one<{ active_run_id: string }>(
        env.DB,
        "SELECT active_run_id FROM control_pipeline_state WHERE job='ads_portfolio'",
      ))!.active_run_id,
    ).toBe(r!.id);
  });
  it('turns the Keepa job on once a key is configured', async () => {
    await seedJobs(env);
    const enabled = async () =>
      (
        await one<{ enabled: number }>(
          env.DB,
          "SELECT enabled FROM control_pipeline_state WHERE job='ext_product_details'",
        )
      )?.enabled;
    expect(await enabled()).toBe(0);
    await seedJobs({ ...env, KEEPA_API_KEY: 'keepa-key' });
    expect(await enabled()).toBe(1);
  });
});
