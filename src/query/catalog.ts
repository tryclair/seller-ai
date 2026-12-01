import { all } from '../db/client';
import type { Env } from '../types';
import { AppError } from '../errors';
import { REPORT_JOBS } from '../registry';
import { ident } from '../util';
import { PRIVATE_TABLE } from './executor';
const DESCRIPTIONS: Record<string, string> = {
  accounts: 'Safe account labels, business key, marketplace, currency, and timezone.',
  ads_daily:
    'One account, date, ad product and campaign. Only campaign reports feed this view. Money is in currency_code; attribution comes from each source report. Never sum unlike currencies.',
  sales_daily:
    'One account, day, parent and child ASIN. Source: Sales and Traffic one-day ASIN reports. This is separate from order-date sales.',
  orders_pnl:
    'One account, order and SKU. net_after_fees is revenue after Amazon fees, before product cost. NULL nmv means refund amount is unknown. pending_changes marks stale derived data. has_each_source does not prove full date coverage; inspect source_versions and source_freshness.',
  sync_status:
    'Job state, next due time, coverage, and the latest attempt for each account and job.',
  source_freshness: 'One row per published or unavailable partition with its source capture time.',
  mart_status: 'Pending P&L work and build times per seller account.',
  agg_ads_daily: 'Daily campaign totals behind ads_daily.',
  orders: 'Order and SKU quantities and revenue from sp_orders and returns.',
  returns_clean: 'Return quantity and refund per order and SKU.',
  final_fees: 'Settlement fees allocated to each order and SKU.',
  fees: 'Allocated fees joined to the order ASIN.',
};
export async function listTables(env: Env) {
  const rows = await all<{ name: string; type: string }>(
    env.DB,
    "SELECT name,type FROM sqlite_master WHERE type IN ('table','view') ORDER BY type,name",
  );
  return rows.filter((row) => !PRIVATE_TABLE.test(row.name));
}
export async function describeTable(env: Env, table: string) {
  if (!/^[a-z][a-z0-9_]*$/.test(table) || PRIVATE_TABLE.test(table))
    throw new AppError('unknown_table', 'Table is outside the published tables.', 404);
  const fields = await all<{ name: string; type: string; notnull: number }>(
    env.DB,
    `PRAGMA table_info(${ident(table)})`,
  );
  if (!fields.length) throw new AppError('unknown_table', 'Table was not found.', 404);
  return {
    table,
    description: REPORT_JOBS.find((job) => job.name === table)?.description ?? DESCRIPTIONS[table],
    columns: fields.map((f) => ({
      column_name: f.name,
      data_type: f.type || 'ANY',
      is_nullable: f.notnull ? 'NO' : 'YES',
    })),
    rules: [
      'Filter account_id or business_key.',
      'Keep currencies separate.',
      'Use campaign reports only for total ad spend.',
      'Check source freshness and gaps.',
    ],
    example: `SELECT * FROM ${table} LIMIT 10`,
  };
}
