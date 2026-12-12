import { describe, it, expect } from 'vitest';
import { getJob } from '../../src/registry';
import { spRequest } from '../../src/amazon/sp-client';
import { archive, readManifest } from '../../src/load/archive';
import { makeChunks } from '../../src/load/chunks';
import { sampleAccount, samplePlan, fakeEnv } from '../helpers';
import type { Account, ChunkManifest, Plan, Run } from '../../src/types';

const india: Account = {
  ...sampleAccount,
  kind: 'seller',
  marketplace_id: 'A21TJRUUN4KGV',
  country_code: 'IN',
  region: 'EU',
  currency_code: 'INR',
  source_timezone: 'Asia/Kolkata',
};
const us: Account = { ...sampleAccount, kind: 'seller', source_timezone: 'America/Los_Angeles' };
const run = (start: string, end: string) =>
  ({ plan: { ...samplePlan, window: { start, end } } }) as unknown as Run;
const main = { id: 'main' };

describe('report request dates', () => {
  it.each([india, us])('asks for exactly the requested day in $source_timezone', (account) => {
    const r = spRequest(account, run('2026-12-01', '2026-12-02'), getJob('sp_sales_traffic'), main);
    expect(r.dataStartTime).toBe('2026-12-01T00:00:00Z');
    expect(r.dataEndTime).toBe('2026-12-01T23:59:59Z');
  });
  it.each(['sp_ba_search_terms', 'sp_ba_catalog_performance', 'sp_search_query_performance'])(
    'asks %s for a Sunday to Saturday week',
    (name) => {
      const r = spRequest(india, run('2026-10-04', '2026-10-11'), getJob(name), main);
      expect([r.dataStartTime, r.dataEndTime]).toEqual([
        '2026-10-04T00:00:00Z',
        '2026-10-10T23:59:59Z',
      ]);
    },
  );
  it('keeps exact local midnight-to-midnight for the time-filtered orders report', () => {
    const r = spRequest(india, run('2026-12-01', '2026-12-02'), getJob('sp_orders'), main);
    expect(r.dataStartTime).toBe('2026-11-30T18:30:00Z');
    expect(r.dataEndTime).toBe('2026-12-01T18:29:59.999Z');
  });
});

describe('Sales and Traffic day check', () => {
  const plan: Plan = {
    ...samplePlan,
    jobVersion: getJob('sp_sales_traffic').version,
    timezone: 'Asia/Kolkata',
    window: { start: '2026-12-01', end: '2026-12-02' },
  };
  const asin = {
    parentAsin: 'B0PARENT01',
    childAsin: 'B0CHILD001',
    salesByAsin: { unitsOrdered: 3, orderedProductSales: { amount: 1275, currencyCode: 'INR' } },
    trafficByAsin: { sessions: 40, pageViews: 52 },
  };
  const load = async (id: string, dates: string[]) => {
    const env = fakeEnv();
    const body = {
      reportSpecification: { dataStartTime: dates[0], dataEndTime: dates.at(-1) },
      salesAndTrafficByDate: dates.map((date) => ({ date, salesByDate: {} })),
      salesAndTrafficByAsin: [asin],
    };
    const key = await archive(env, id, new Response(JSON.stringify(body)), {
      sourceId: id,
      accountId: india.id,
      job: 'sp_sales_traffic',
      plan,
      part: main,
      compression: 'none',
      format: 'json',
      capturedAt: plan.asOf,
    });
    const manifest = await readManifest<ChunkManifest>(
      env.RAW,
      await makeChunks(env, key, getJob('sp_sales_traffic'), india),
    );
    const lines = await Promise.all(
      manifest.chunks.map(async (k) => (await env.RAW.get(k))!.text()),
    );
    const rows = lines
      .join('')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l));
    // Publish blocks the day unless the manifest count equals the rows actually written.
    expect(manifest.rows).toBe(rows.length);
    return rows;
  };

  it('stores the ASIN rows of a one-day report under that day', async () => {
    const rows = await load('one-day', ['2026-12-01']);
    expect(rows).toHaveLength(1);
    expect(rows[0].partitionKey).toBe('2026-12-01');
    expect(rows[0].row).toMatchObject({ report_date: '2026-12-01', child_asin: 'B0CHILD001' });
  });
  it('blocks a report that also holds the day before', async () => {
    await expect(load('two-days', ['2026-11-30', '2026-12-01'])).rejects.toMatchObject({
      code: 'outside_window',
    });
  });
});
