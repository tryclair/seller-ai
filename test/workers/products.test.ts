import { beforeEach, expect, it } from 'vitest';
import { SELF, env as bindings } from 'cloudflare:test';
import type { Env } from '../../src/types';
import { insertAccount, resetDB, sampleAccount } from '../helpers';
import { run } from '../../src/db/client';
const env = bindings as unknown as Env;
const base = 'https://sellerinfra.test';
const ADS = sampleAccount.id;
const SELLER = 'A1SELLERID';
const META = "'h','2026-11-01T00:00:00Z','p',1";
beforeEach(async () => {
  await resetDB(env);
});
async function signedIn() {
  const minted = await SELF.fetch(base + '/api/signin-link', {
    method: 'POST',
    headers: { authorization: 'Bearer worker-test' },
  });
  const { url } = (await minted.json()) as { url: string };
  const used = await SELF.fetch(url, { redirect: 'manual' });
  return used.headers.get('set-cookie')!.split(';')[0]!;
}
const day = (n: number) => new Date(Date.UTC(2026, 10, 19 - n)).toISOString().slice(0, 10);
async function ad(date: string, adGroup: string, asin: string, m: number[]) {
  const [impressions, clicks, spend, sales, orders] = m;
  await run(
    env.DB,
    `INSERT INTO ads_sp_advertised_product(account_id,report_date,campaign_id,ad_group_id,ad_id,asin,impressions,clicks,spend,sales,orders,_row_hash,_loaded_at,_partition_key,_source_generation)
     VALUES(?,?,'c1',?,?,?,?,?,?,?,?,${META})`,
    [ADS, date, adGroup, asin + adGroup, asin, impressions, clicks, spend, sales, orders],
  );
}
// Keepa's current array: [1] lowest new price, [3] BSR, [16] rating x10, [17] review count.
async function keepa(
  asin: string,
  title: string,
  bsr: number,
  buyBox: Record<string, unknown>,
  extra: { newPrice?: number; rating?: number; reviews?: number; tree?: unknown[] } = {},
) {
  const current = Array(18).fill(-1);
  current[1] = extra.newPrice ?? -1;
  current[3] = bsr;
  current[16] = extra.rating ?? -1;
  current[17] = extra.reviews ?? -1;
  await run(
    env.DB,
    `INSERT INTO ext_product_details(account_id,asin,domain,title,stats,category_tree,_row_hash,_loaded_at,_partition_key,_source_generation)
     VALUES(?,?,'1',?,?,?,${META})`,
    [
      ADS,
      asin,
      title,
      JSON.stringify({ current, ...buyBox }),
      extra.tree ? JSON.stringify(extra.tree) : null,
    ],
  );
}
async function seed() {
  await insertAccount(env);
  // The Seller account in the same marketplace; its Amazon ID marks the Buy Box as yours.
  await run(
    env.DB,
    "INSERT INTO control_accounts(id,kind,amazon_id,marketplace_id,business_key,country_code,region,currency_code,source_timezone,refresh_token_enc) VALUES('acct_seller','seller',?,'ATVPDKIKX0DER','x','US','NA','USD','America/Los_Angeles','e')",
    [SELLER],
  );
  await ad(day(0), 'g1', 'B000000AAA', [1000, 20, 30, 120, 4]);
  await ad(day(1), 'g2', 'B000000AAA', [1000, 30, 20, 0, 0]);
  await ad(day(0), 'g1', 'B000000BBB', [500, 5, 70, 0, 0]);
  await ad(day(0), 'g1', 'B000000CCC', [100, 1, 5, 10, 1]);
  await ad(day(0), 'g1', 'B000000DDD', [100, 1, 4, 10, 1]);
  await ad(day(0), 'g1', 'B000000EEE', [100, 1, 3, 10, 1]);
  // Outside the last 30 days, so it never counts.
  await ad(day(30), 'g1', 'B000000AAA', [9999, 999, 999, 999, 99]);
  await keepa(
    'B000000AAA',
    'Phone case',
    4200,
    { buyBoxSellerId: SELLER, buyBoxPrice: 29900 },
    {
      newPrice: 27900,
      rating: 43,
      reviews: 1250,
      tree: [
        { catId: '1', name: 'Electronics' },
        { catId: '1389425031', name: 'Screen Protectors' },
      ],
    },
  );
  // No Buy Box price, so the price falls back to the lowest new price; zero reviews is a real count.
  await keepa(
    'B000000CCC',
    'Screen glass',
    15,
    { buyBoxSellerId: 'A3OTHER', buyBoxPrice: -1 },
    { newPrice: 19900, reviews: 0 },
  );
  await keepa('B000000DDD', 'Cable', 900, {
    buyBoxSellerId: 'AT1AMAZON',
    buyBoxIsAmazon: true,
    buyBoxPrice: 9900,
  });
  await keepa('B000000EEE', 'Charger', 50, { buyBoxSellerId: null, buyBoxPrice: -1 });
  // B has no Keepa row, so its Buy Box is unknown.
}

it('lists each advertised ASIN with its title, Buy Box holder, BSR and ad numbers', async () => {
  await seed();
  const cookie = await signedIn();
  const get = async (q = '') =>
    (
      await SELF.fetch(`${base}/ui/api/products?accountId=${ADS}&${q}`, { headers: { cookie } })
    ).json() as Promise<any>;
  const list = await get();
  expect(list.window).toEqual({ from: day(29), to: day(0), currency: 'USD' });
  expect(list.total).toBe(5);
  expect(list.rows.map((r: any) => [r.asin, r.buyBox])).toEqual([
    ['B000000BBB', null],
    ['B000000AAA', 'you'],
    ['B000000CCC', 'other'],
    ['B000000DDD', 'amazon'],
    ['B000000EEE', 'none'],
  ]);
  expect(list.rows[1]).toEqual({
    asin: 'B000000AAA',
    title: 'Phone case',
    bsr: 4200,
    node: 'Screen Protectors',
    nodeId: '1389425031',
    price: 299,
    rating: 4.3,
    reviews: 1250,
    buyBox: 'you',
    buyBoxSeller: SELLER,
    impressions: 2000,
    clicks: 50,
    spend: 50,
    sales: 120,
    orders: 4,
  });
  expect(list.rows[2]).toMatchObject({
    buyBoxSeller: 'A3OTHER',
    price: 199,
    rating: null,
    reviews: 0,
    node: null,
  });
  expect(list.rows[0]).toMatchObject({ price: null, rating: null, reviews: null, node: null });
  expect((await get('sort=reviews')).rows[0].asin).toBe('B000000AAA');
  expect((await get('sort=price&dir=asc')).rows.map((r: any) => r.asin)).toEqual([
    'B000000DDD',
    'B000000CCC',
    'B000000AAA',
    'B000000BBB',
    'B000000EEE',
  ]);
  // Best rank first; products without a rank last.
  expect((await get('sort=bsr&dir=asc')).rows.map((r: any) => r.asin)).toEqual([
    'B000000CCC',
    'B000000EEE',
    'B000000DDD',
    'B000000AAA',
    'B000000BBB',
  ]);
  // The filter matches ASIN or title.
  expect((await get('q=phone')).rows.map((r: any) => r.asin)).toEqual(['B000000AAA']);
  expect((await get('q=bbb')).rows.map((r: any) => r.asin)).toEqual(['B000000BBB']);
  expect((await get('q=nothing')).total).toBe(0);
  expect((await get('sort=nonsense')).sort).toBe('spend');
  const seller = await SELF.fetch(`${base}/ui/api/products?accountId=acct_seller`, {
    headers: { cookie },
  });
  expect(seller.status).toBe(400);
});

it('shows Buy Box as unknown until Keepa sends it, and nothing before the first ad report', async () => {
  await insertAccount(env);
  const cookie = await signedIn();
  const get = async () =>
    (
      await SELF.fetch(`${base}/ui/api/products?accountId=${ADS}`, { headers: { cookie } })
    ).json() as Promise<any>;
  expect(await get()).toMatchObject({ window: null, rows: [], total: 0 });
  await ad(day(0), 'g1', 'B000000AAA', [10, 1, 2, 0, 0]);
  // Keepa rows fetched without Buy Box data carry -2 and no seller.
  await keepa('B000000AAA', 'Case', 10, { buyBoxPrice: -2 });
  expect((await get()).rows).toMatchObject([{ asin: 'B000000AAA', buyBox: null, bsr: 10 }]);
});

it('returns every matching row at once for a download, past the 50-row page', async () => {
  await insertAccount(env);
  for (let i = 0; i < 60; i++)
    await ad(day(0), 'g1', 'B0' + String(i).padStart(8, '0'), [100, 2, 60 - i, 0, 0]);
  const cookie = await signedIn();
  const get = async (q: string) =>
    (
      await SELF.fetch(`${base}/ui/api/products?accountId=${ADS}&${q}`, { headers: { cookie } })
    ).json() as Promise<any>;
  expect((await get('')).rows).toHaveLength(50);
  const all = await get('all=1&page=2');
  expect(all.rows).toHaveLength(60);
  expect(all.total).toBe(60);
  expect(all.rows[0].asin).toBe('B000000000');
  // The download keeps the filter.
  expect((await get('all=1&q=B00000005')).rows).toHaveLength(10);
});
