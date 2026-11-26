import { beforeEach, expect, it } from 'vitest';
import { env as bindings } from 'cloudflare:test';
import type { Env } from '../../src/types';
import { insertAccount, resetDB, sampleAccount } from '../helpers';
import { all, run } from '../../src/db/client';
const env = bindings as unknown as Env;
const migration = bindings.TEST_MIGRATIONS.find((m) => m.name.startsWith('0020_'))!;
beforeEach(async () => {
  await resetDB(env);
});
const ago = (days: number) => new Date(Date.now() - days * 864e5).toISOString();

it('marks Keepa products fetched in the last week as due again, and nothing else', async () => {
  expect(migration.name).toBe('0020_refetch_keepa_ratings.sql');
  await insertAccount(env);
  const recent = ago(1),
    old = ago(10);
  await run(
    env.DB,
    `INSERT INTO control_partitions(account_id,job,partition_key,status,source_generation,source_captured_at) VALUES
     (?1,'ext_product_details','["B0AAAAAAA1","10"]','published',1,?2),
     (?1,'ext_product_details','["B0AAAAAAA2","10"]','published',1,?3),
     (?1,'ads_sp_campaign','2026-11-20','published',1,?2)`,
    [sampleAccount.id, recent, old],
  );
  for (const sql of migration.queries) await run(env.DB, sql);
  const rows = await all<{ job: string; partition_key: string; source_captured_at: string }>(
    env.DB,
    'SELECT job,partition_key,source_captured_at FROM control_partitions ORDER BY job,partition_key',
  );
  const byKey = Object.fromEntries(
    rows.map((r) => [r.job + r.partition_key, r.source_captured_at]),
  );
  // The run refetches a product when its last download is over 7 days old.
  const week = Date.now() - 7 * 864e5;
  expect(Date.parse(byKey['ext_product_details["B0AAAAAAA1","10"]']!)).toBeLessThan(week);
  expect(byKey['ext_product_details["B0AAAAAAA2","10"]']).toBe(old);
  expect(byKey['ads_sp_campaign2026-11-20']).toBe(recent);
});
