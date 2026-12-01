import { beforeEach, describe, it, expect } from 'vitest';
import { env as bindings } from 'cloudflare:test';
import { fakeEnv, resetDB, insertAccount, activeRun, staged, sampleAccount } from '../helpers';
import { all, one, run } from '../../src/db/client';
import { publish } from '../../src/load/publish';
import { claim } from '../../src/control/claims';
import { stageChunk } from '../../src/load/stage';
import { executeQuery } from '../../src/query/executor';
import { savedRequest, saveRequest } from '../../src/api/requests';
import { cleanup } from '../../src/control/cleanup';
import { buildMarts } from '../../src/marts/run';
describe('D1 engine', () => {
  const env = fakeEnv(bindings.DB);
  const count = async (table: string) => (await all(env.DB, `SELECT 1 FROM ${table}`)).length;
  beforeEach(async () => {
    await resetDB(env);
    await insertAccount(env);
  });
  const campaign = (id = '123', spend = '1.25') => ({
    date: '2026-10-01',
    campaignId: id,
    campaignName: 'Campaign',
    cost: spend,
    impressions: '100',
    clicks: '3',
    purchases14d: '1',
    unitsSoldClicks14d: '2',
    sales14d: '8.00',
  });
  it('has one owner under a claim race', async () => {
    await run(
      env.DB,
      "INSERT INTO control_pipeline_state(account_id,job) VALUES(?,'ads_sp_campaign')",
      [sampleAccount.id],
    );
    const claims = await Promise.all(
      Array.from({ length: 8 }, () => claim(env.DB, env, sampleAccount.id, 'ads_sp_campaign')),
    );
    expect(new Set(claims.filter(Boolean).map((r) => r!.id)).size).toBe(1);
    expect(await count('control_runs')).toBe(1);
  });
  it('keeps old rows visible until publish, removes absent rows, and makes commit retry safe', async () => {
    const r = await activeRun(env),
      p = await staged(env, r, [campaign('123'), campaign('124')]);
    expect(await count('ads_sp_campaign')).toBe(0);
    expect(await count('staging_rows')).toBe(2);
    const counts = await publish(env, r, p, 'windows/first');
    expect(counts.inserted).toBe(2);
    expect(await count('staging_rows')).toBe(0);
    expect(await count('staging_parts')).toBe(0);
    expect(await publish(env, r, p, 'windows/first')).toEqual(counts);
    const failed = await activeRun(env, 'ads_sb_campaign', '5');
    await staged(env, failed, [campaign('9')]);
    await run(env.DB, "UPDATE control_runs SET status='failed',finished_at=? WHERE id=?", [
      new Date(Date.now() - 2 * 86400000).toISOString(),
      failed.id,
    ]);
    expect(await count('staging_rows')).toBe(1);
    await cleanup(env);
    expect(await count('staging_rows')).toBe(0);
    const r2 = await activeRun(env, 'ads_sp_campaign', '2'),
      p2 = await staged(env, r2, [campaign('123')]);
    expect(await count('ads_sp_campaign')).toBe(2);
    const second = await publish(env, r2, p2, 'windows/second');
    expect(second).toMatchObject({ inserted: 0, updated: 0, deleted: 1, unchanged: 1 });
    expect(await count('agg_ads_daily')).toBe(1);
    const row = await one<{ spend: number; campaign_id: string }>(
      env.DB,
      'SELECT campaign_id,spend FROM ads_daily',
    );
    expect(row).toEqual({ campaign_id: '123', spend: 1.25 });
  });
  it('loads chunks once and rejects missing source parts', async () => {
    const r = await activeRun(env),
      p = await staged(env, r, [campaign()]),
      s = p.sources[0]!;
    await stageChunk(env, r, s.id, s.chunks[0]!);
    expect(await count('staging_rows')).toBe(1);
    await expect(publish(env, r, { sources: [], complete: true }, 'windows/bad')).rejects.toThrow(
      'complete source set',
    );
  });
  it('publishes a listing snapshot without requiring a date header', async () => {
    const r = await activeRun(env, 'sp_listings', '10');
    const result = await publish(
      env,
      r,
      await staged(env, r, [{ seller_sku: 'SKU', asin1: 'B000000001', quantity: '1' }]),
      'windows/listing',
    );
    expect(result.inserted).toBe(1);
  });
  it('rebuilds P&L for changed order rows and skips unchanged order refreshes', async () => {
    await run(env.DB, "UPDATE control_accounts SET kind='seller' WHERE id=?", [sampleAccount.id]);
    const row = {
      amazon_order_id: 'order-1',
      order_item_id: 'line-1',
      sku: 'SKU',
      asin: 'B000000001',
      purchase_date: '2026-10-01T12:00:00Z',
      quantity: '1',
      item_price: '100',
      item_status: 'Shipped',
    };
    const first = await activeRun(env, 'sp_orders', '20');
    await publish(env, first, await staged(env, first, [row]), 'windows/order-first');
    await buildMarts(env);
    const second = await activeRun(env, 'sp_orders', '21');
    const same = await publish(env, second, await staged(env, second, [row]), 'windows/order-same');
    expect(same.unchanged).toBe(1);
    expect(await count('control_mart_queue')).toBe(0);
    const third = await activeRun(env, 'sp_orders', '22');
    await publish(
      env,
      third,
      await staged(env, third, [{ ...row, quantity: '2', item_price: '200' }]),
      'windows/order-change',
    );
    expect(await count('control_mart_queue')).toBe(1);
    await buildMarts(env);
    expect(await one(env.DB, 'SELECT sale_qty,gmv FROM orders')).toEqual({ sale_qty: 2, gmv: 200 });
  });
  it('rejects duplicate keys without touching live data', async () => {
    const r = await activeRun(env);
    await expect(staged(env, r, [campaign(), campaign()])).rejects.toThrow('duplicate');
    expect(await count('ads_sp_campaign')).toBe(0);
  });
  it('keeps a newer empty partition safe from old data', async () => {
    const r = await activeRun(env, 'ads_sp_campaign', '9');
    await publish(env, r, await staged(env, r, []), 'windows/empty');
    const older = await activeRun(env, 'ads_sp_campaign', '3');
    await expect(
      publish(env, older, await staged(env, older, [campaign()]), 'windows/old'),
    ).rejects.toThrow('newer source');
    expect(await count('ads_sp_campaign')).toBe(0);
  });
  it('replaces a whole settlement revision, preserves repeated lines, and rejects tied conflicting documents', async () => {
    const row = {
      settlement_id: 'settle-1',
      order_id: 'order-1',
      amount_type: 'ItemFees',
      amount_description: 'Commission',
      amount: '-10',
    };
    const total = async () =>
      (await one<{ total: number }>(env.DB, 'SELECT sum(amount) AS total FROM sp_settlements'))!
        .total;
    const r = await activeRun(env, 'sp_settlements', '30'),
      old = await staged(env, r, [row], {
        id: 'old',
        options: { sourceCreatedAt: '2026-10-01T00:00:00Z' },
      }),
      newer = await staged(
        env,
        r,
        [
          { ...row, amount: '-4' },
          { ...row, amount: '-4' },
        ],
        { id: 'new', options: { sourceCreatedAt: '2026-10-02T00:00:00Z' } },
      );
    const result = await publish(
      env,
      r,
      { complete: true, sources: [...old.sources, ...newer.sources] },
      'windows/settlement',
    );
    expect(result.seen).toBe(2);
    expect(await total()).toBe(-8);
    const tied = await activeRun(env, 'sp_settlements', '31'),
      a = await staged(env, tied, [row], {
        id: 'a',
        options: { sourceCreatedAt: '2026-10-03T00:00:00Z' },
      }),
      b = await staged(env, tied, [{ ...row, amount: '-7' }], {
        id: 'b',
        options: { sourceCreatedAt: '2026-10-03T00:00:00Z' },
      });
    await expect(
      publish(env, tied, { complete: true, sources: [...a.sources, ...b.sources] }, 'windows/tied'),
    ).rejects.toThrow('same source time');
    expect(await total()).toBe(-8);
    const backfill = await activeRun(env, 'sp_settlements', '32'),
      olderDocument = await staged(env, backfill, [row], {
        id: 'backfill',
        options: { sourceCreatedAt: '2026-10-01T00:00:00Z' },
      });
    expect(await publish(env, backfill, olderDocument, 'windows/old-document')).toMatchObject({
      superseded: 1,
      inserted: 0,
      updated: 0,
      deleted: 0,
    });
    expect(await total()).toBe(-8);
  });
  it('fences a stale runner', async () => {
    const r = await activeRun(env),
      p = await staged(env, r, [campaign()]);
    await activeRun(env, 'ads_sp_campaign', '2');
    await expect(publish(env, r, p, 'windows/stale')).rejects.toThrow();
  });
  it('stores one request and detects reuse with a new body', async () => {
    const work = [{ accountId: sampleAccount.id, job: 'ads_sp_campaign' }],
      a = await saveRequest(env, 'same', 'POST', '/api/sync/run', { jobs: ['a'] }, work),
      b = await saveRequest(env, 'same', 'POST', '/api/sync/run', { jobs: ['a'] }, work);
    expect(a).toEqual(b);
    await expect(
      savedRequest(env, 'same', 'POST', '/api/sync/run', { jobs: ['b'] }),
    ).rejects.toThrow('different request');
  });
  it('caps outer rows even when SQL has an inner LIMIT and keeps private tables out of reach', async () => {
    const result = await executeQuery(
      env,
      'WITH RECURSIVE s(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM s WHERE i<2000) SELECT i, 0.25 AS money FROM s LIMIT 1800',
    );
    expect(result.rowCount).toBe(1000);
    expect(result.truncated).toBe(true);
    expect(result.rows[0]).toEqual({ i: 1, money: 0.25 });
    expect(result.columns).toEqual([{ name: 'i' }, { name: 'money' }]);
    await expect(
      executeQuery(env, "SELECT replace(hex(zeroblob(1200000)),'0','x') AS huge"),
    ).rejects.toMatchObject({ code: 'result_too_large' });
    await expect(
      executeQuery(env, 'SELECT refresh_token_enc FROM control_accounts'),
    ).rejects.toMatchObject({ code: 'read_denied' });
    await expect(executeQuery(env, 'SELECT * FROM nowhere')).rejects.toMatchObject({
      code: 'invalid_sql',
    });
    expect((await executeQuery(env, 'SELECT * FROM accounts')).rows).toHaveLength(1);
  });
});
