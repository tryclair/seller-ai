import { z } from 'zod';
import type { Env } from '../types';
import { list, named, one } from '../db/client';
import { account } from '../db/control';
import { AppError } from '../errors';
// The Products page: one row per advertised ASIN for an Advertising account, as on the old
// Metabase ASIN dashboard. Ad numbers come from the Sponsored Products advertised product report
// over the last 30 days up to the account's latest synced day; title, browse node, price, rating,
// reviews, BSR and the Buy Box holder come from Keepa. A download asks for every row at once. Sort keys come from a fixed list, never from the request as SQL.
export const PAGE_SIZE = 50;
const DOWNLOAD_MAX = 10_000;
const DAYS = 30;
const SORTS: Record<string, string> = {
  asin: 'asin',
  title: 'title',
  node: 'node',
  price: 'price',
  rating: 'rating',
  reviews: 'reviews',
  buyBox: 'buyBox',
  bsr: 'bsr',
  spend: 'spend',
  sales: 'sales',
  ctr: 'clicks*1.0/nullif(impressions,0)',
  cvr: 'orders*1.0/nullif(clicks,0)',
  acos: 'spend/nullif(sales,0)',
};
const ListQuery = z.object({
  accountId: z.string().min(1).max(80),
  sort: z.string().max(20).optional(),
  dir: z.enum(['asc', 'desc']).default('desc'),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  q: z.string().max(100).optional(),
  all: z.literal('1').optional(),
});

// Who holds the Buy Box, from Keepa's stats: 'you' when the seller ID is one of the connected
// Seller accounts in this marketplace, 'amazon' for Amazon retail, 'none' when Keepa saw no Buy Box,
// 'other' for anyone else, and null when Keepa has not sent Buy Box data for the ASIN yet.
const ROWS = `
WITH ad AS (
  SELECT asin, sum(impressions) AS impressions, sum(clicks) AS clicks, sum(spend) AS spend,
    coalesce(sum(sales),0) AS sales, coalesce(sum(orders),0) AS orders
  FROM ads_sp_advertised_product
  WHERE account_id=$account AND report_date BETWEEN $from AND $to
  GROUP BY asin),
kp AS (
  SELECT asin, title,
    CAST(json_extract(stats,'$.current[3]') AS INTEGER) AS bsr,
    json_extract(stats,'$.buyBoxSellerId') AS sellerId,
    json_extract(stats,'$.buyBoxIsAmazon') AS isAmazon,
    CAST(json_extract(stats,'$.buyBoxPrice') AS INTEGER) AS bbPrice,
    CAST(json_extract(stats,'$.current[1]') AS INTEGER) AS newPrice,
    CAST(json_extract(stats,'$.current[16]') AS INTEGER) AS rating,
    CAST(json_extract(stats,'$.current[17]') AS INTEGER) AS reviews,
    json_extract(category_tree,'$[#-1].name') AS node,
    json_extract(category_tree,'$[#-1].catId') AS nodeId,
    row_number() OVER (PARTITION BY asin ORDER BY _loaded_at DESC) AS rn
  FROM ext_product_details WHERE account_id=$account),
rows AS (
  SELECT ad.asin AS asin, kp.title AS title, CASE WHEN kp.bsr>0 THEN kp.bsr END AS bsr,
    kp.node AS node, kp.nodeId AS nodeId,
    CASE WHEN kp.bbPrice>0 THEN kp.bbPrice/100.0 WHEN kp.newPrice>0 THEN kp.newPrice/100.0 END AS price,
    CASE WHEN kp.rating>0 THEN kp.rating/10.0 END AS rating,
    CASE WHEN kp.reviews>=0 THEN kp.reviews END AS reviews,
    CASE
      WHEN kp.sellerId IS NULL AND (kp.bbPrice IS NULL OR kp.bbPrice=-2) THEN NULL
      WHEN kp.sellerId IN (SELECT value FROM json_each($own)) THEN 'you'
      WHEN kp.isAmazon IN (1,'true') THEN 'amazon'
      WHEN kp.sellerId IS NULL OR kp.sellerId IN ('','-1') THEN 'none'
      ELSE 'other'
    END AS buyBox,
    CASE WHEN kp.sellerId NOT IN ('','-1') THEN kp.sellerId END AS buyBoxSeller,
    ad.impressions AS impressions, ad.clicks AS clicks, ad.spend AS spend, ad.sales AS sales,
    ad.orders AS orders
  FROM ad LEFT JOIN kp ON kp.asin=ad.asin AND kp.rn=1)`;

export async function productsView(env: Env, url: URL) {
  const query = ListQuery.parse(Object.fromEntries(url.searchParams));
  const a = await account(env.DB, query.accountId);
  if (a.kind !== 'ads')
    throw new AppError('not_ads', 'The Products page needs an Advertising account.', 400);
  const key = query.sort && query.sort in SORTS ? query.sort : 'spend';
  const base = { rows: [], total: 0, page: query.page, pageSize: PAGE_SIZE, sort: key, dir: query.dir };
  const last = await one<{ to: string | null }>(
    env.DB,
    'SELECT max(report_date) AS "to" FROM ads_sp_advertised_product WHERE account_id=?',
    [a.id],
  );
  if (!last?.to) return { window: null, ...base };
  const window = {
    from: new Date(Date.parse(last.to + 'T00:00:00Z') - (DAYS - 1) * 864e5).toISOString().slice(0, 10),
    to: last.to,
    currency: a.currency_code,
  };
  const own = await env.DB.prepare(
    "SELECT amazon_id FROM control_accounts WHERE kind='seller' AND marketplace_id=?",
  )
    .bind(a.marketplace_id)
    .all<{ amazon_id: string }>();
  const dir = query.dir === 'asc' ? 'ASC' : 'DESC';
  const q = query.q?.trim() ? '%' + query.q.trim().replace(/[\\%_]/g, (c) => '\\' + c) + '%' : null;
  const result = await named(
    env.DB,
    `${ROWS}
     SELECT *, count(*) OVER () AS _total FROM rows
     WHERE ($q IS NULL OR asin LIKE $q ESCAPE '\\' OR title LIKE $q ESCAPE '\\')
     ORDER BY ${SORTS[key]} ${dir} NULLS LAST, spend DESC, asin
     LIMIT ${query.all ? DOWNLOAD_MAX : PAGE_SIZE} OFFSET $offset`,
    {
      account: a.id,
      from: window.from,
      to: window.to,
      own: list(own.results.map((s) => s.amazon_id)),
      q,
      offset: query.all ? 0 : (query.page - 1) * PAGE_SIZE,
    },
  ).all<Record<string, unknown>>();
  const rows = result.results;
  return {
    window,
    ...base,
    total: Number(rows[0]?._total ?? 0),
    rows: rows.map((r) => ({
      asin: String(r.asin),
      title: (r.title as string | null) ?? null,
      bsr: r.bsr == null ? null : Number(r.bsr),
      node: (r.node as string | null) ?? null,
      nodeId: r.nodeId == null ? null : String(r.nodeId),
      price: r.price == null ? null : Number(r.price),
      rating: r.rating == null ? null : Number(r.rating),
      reviews: r.reviews == null ? null : Number(r.reviews),
      buyBox: (r.buyBox as string | null) ?? null,
      buyBoxSeller: r.buyBoxSeller == null ? null : String(r.buyBoxSeller),
      impressions: Number(r.impressions ?? 0),
      clicks: Number(r.clicks ?? 0),
      spend: Number(r.spend ?? 0),
      sales: Number(r.sales ?? 0),
      orders: Number(r.orders ?? 0),
    })),
  };
}
