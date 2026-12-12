import { describe, it, expect } from 'vitest';
import { REPORT_JOBS, getJob } from '../../src/registry';
import { jsonRows, tsvRows } from '../../src/load/parsers/stream';
import { guardSQL } from '../../src/query/executor';
import { chooseWindow, nextScheduled, readyEnd } from '../../src/planner/windows';
import { encrypt, decrypt } from '../../src/auth/crypto';
import { sampleAccount, samplePlan, fakeEnv } from '../helpers';
import { archive, readManifest } from '../../src/load/archive';
import { asinBatches } from '../../src/workflows/service';
import { makeChunks } from '../../src/load/chunks';
const stream = (s: string) => new Response(s).body!;
async function collect<T>(items: AsyncIterable<T>) {
  const rows: T[] = [];
  for await (const row of items) rows.push(row);
  return rows;
}
describe('report contracts', () => {
  it('has 27 unique jobs with typed keys', () => {
    expect(REPORT_JOBS).toHaveLength(27);
    expect(new Set(REPORT_JOBS.map((j) => j.name)).size).toBe(27);
    for (const j of REPORT_JOBS)
      for (const key of j.key) expect(j.columns[key]?.required).toBe(true);
  });
  it('keeps dates and source IDs required', () => {
    expect(() =>
      getJob('ads_sp_campaign').map(
        { campaignId: '999999999999999999' },
        sampleAccount,
        samplePlan,
        { id: 'main' },
        0,
      ),
    ).toThrow('report_date');
  });
  it('keeps BA clicked ASIN in the key', () =>
    expect(getJob('sp_ba_search_terms').key).toContain('clicked_asin'));
  it('does not silently enable an unproven return key', () =>
    expect(getJob('sp_returns').blockedReason).toBeTruthy());
  it('keeps the marketplace-wide search terms report off', () =>
    expect(getJob('sp_ba_search_terms').blockedReason).toBeTruthy());
  it('splits ASIN requests by actual character length', () => {
    const batches = asinBatches(
      Array.from({ length: 45 }, (_, i) => 'B' + String(i).padStart(9, '0')),
    );
    expect(batches.flat()).toHaveLength(45);
    expect(batches.every((b) => b.join(' ').length <= 190)).toBe(true);
  });
});
describe('streaming files', () => {
  it('rejects a financial document with no settlement identity', async () => {
    const env = fakeEnv();
    const key = await archive(env, 'empty-settlement', new Response('settlement-id\n'), {
      sourceId: 'empty-settlement',
      accountId: sampleAccount.id,
      job: 'sp_settlements',
      plan: samplePlan,
      part: { id: 'main' },
      compression: 'none',
      format: 'tsv',
      capturedAt: samplePlan.asOf,
    });
    await expect(
      makeChunks(env, key, getJob('sp_settlements'), sampleAccount),
    ).rejects.toMatchObject({ code: 'missing_settlement_identity' });
  });
  it('retries a failed chunk write instead of calling the file corrupt', async () => {
    const env = fakeEnv();
    const key = await archive(
      env,
      'write-fails',
      new Response('settlement-id\tamount\n123\t10.00\n'),
      {
        sourceId: 'write-fails',
        accountId: sampleAccount.id,
        job: 'sp_settlements',
        plan: samplePlan,
        part: { id: 'main' },
        compression: 'none',
        format: 'tsv',
        capturedAt: samplePlan.asOf,
      },
    );
    const put = env.RAW.put.bind(env.RAW);
    env.RAW.put = (async (k: string, ...rest: unknown[]) => {
      if (k.endsWith('.ndjson')) throw new Error('Network connection lost.');
      return (put as any)(k, ...rest);
    }) as typeof env.RAW.put;
    await expect(
      makeChunks(env, key, getJob('sp_settlements'), sampleAccount),
    ).rejects.toMatchObject({ code: 'source_read_failed', retryable: true });
  });
  it('still blocks malformed JSON as a bad source file', async () => {
    await expect(collect(jsonRows(stream('[{"id":1},{'), ['$.*']))).rejects.toMatchObject({
      code: 'invalid_source',
      retryable: false,
    });
  });
  it('keeps large IDs and exact money', async () => {
    const rows = await collect(
      jsonRows(stream('[{"id":999999999999999999,"money":0.100000000000000001}]'), ['$.*']),
    );
    expect(rows).toEqual([{ id: '999999999999999999', money: '0.100000000000000001' }]);
  });
  it('reads nested report arrays', async () =>
    expect(
      await collect(
        jsonRows(stream('{"metadata":{},"dataByAsin":[{"asin":"B000000001"}]}'), [
          '$.dataByAsin.*',
        ]),
      ),
    ).toEqual([{ asin: 'B000000001' }]));
  it('rejects truncated JSON', async () =>
    expect(collect(jsonRows(stream('[{"id":1}'), ['$.*']))).rejects.toThrow());
  it('rejects a missing report array instead of publishing an empty window', async () =>
    expect(
      collect(jsonRows(stream('{"message":"not a report"}'), ['$.dataByAsin.*'])),
    ).rejects.toThrow('expected report array'));
  it('rejects a header-only error page', async () =>
    expect(collect(tsvRows(stream('Access denied\n'), [['amazon_order_id']]))).rejects.toThrow(
      'required report header',
    ));
  it('reads quoted tabs and embedded newlines', async () =>
    expect(await collect(tsvRows(stream('sku\titem-name\nA\t"one\ttwo\nthree"\n')))).toEqual([
      { sku: 'A', item_name: 'one\ttwo\nthree' },
    ]));
  it('rejects incomplete TSV', async () =>
    expect(collect(tsvRows(stream('sku\tname\nA\t"broken')))).rejects.toThrow());
  it('archives complete bytes once', async () => {
    const env = fakeEnv();
    const meta = {
      sourceId: 's',
      accountId: 'a',
      job: 'j',
      plan: samplePlan,
      part: { id: 'm' },
      compression: 'none' as const,
      format: 'json' as const,
      capturedAt: samplePlan.asOf,
    };
    const key = await archive(env, 's', new Response('[]'), meta);
    const m = await readManifest<{ bytes: number; checksum: string }>(env.RAW, key);
    expect(m.bytes).toBe(2);
    expect(m.checksum).toHaveLength(64);
    expect(await archive(env, 's', new Response('different'), meta)).toBe(key);
  });
});
describe('planning and reads', () => {
  it('fills the oldest gap before recent refreshes', () => {
    const j = { ...getJob('ads_sp_campaign'), lookbackDays: 4, windowDays: 2 };
    expect(
      chooseWindow(
        j,
        '2026-10-06T12:00:00Z',
        'UTC',
        new Set(['2026-10-02', '2026-10-04', '2026-10-05']),
      )?.window,
    ).toEqual({ start: '2026-10-03', end: '2026-10-04' });
  });
  it('uses local time through daylight saving', () =>
    expect(
      nextScheduled(getJob('ads_sp_campaign'), '2026-11-01T08:30:00Z', 'America/Los_Angeles'),
    ).toBe('2026-11-01T10:00:00Z'));
  it('waits for full weeks', () =>
    expect(readyEnd(getJob('sp_ba_search_terms'), '2026-10-14T12:00:00Z', 'UTC')).toBe(
      '2026-10-11',
    ));
  it('allows useful aggregate queries', () =>
    expect(guardSQL('SELECT sum(spend) FROM ads_daily;')).toContain('sum'));
  it('allows SQLite functions that only share the private prefix', () =>
    expect(guardSQL('SELECT sqlite_version() AS v')).toContain('sqlite_version'));
  it.each([
    'DELETE FROM ads_sp_campaign',
    'SELECT 1; SELECT 2',
    'WITH x AS (DELETE FROM ads_sp_campaign RETURNING *) SELECT * FROM x',
    'PRAGMA table_info(accounts)',
    'SELECT refresh_token_enc FROM control_accounts',
    'SELECT * FROM "staging_rows"',
    'SELECT sql FROM sqlite_master',
  ])('rejects unsafe SQL: %s', (sql) => expect(() => guardSQL(sql)).toThrow());
  it('encrypts tokens with a fresh nonce', async () => {
    const key = btoa('s'.repeat(32)),
      a = await encrypt('secret-token', key),
      b = await encrypt('secret-token', key);
    expect(a).not.toBe(b);
    expect(await decrypt(a, key)).toBe('secret-token');
    await expect(decrypt(a, btoa('x'.repeat(32)))).rejects.toThrow();
  });
});
