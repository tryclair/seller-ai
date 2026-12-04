import { getJob } from '../registry';
// Plain-language status for AI clients, so any model can relay it without knowing the engine.
export interface StatusRow {
  job: string;
  enabled: number | boolean;
  status: string | null;
  step: string | null;
  cursor_end: string | null;
  next_due_at: string | null;
  blocked_reason: string | null;
  error_code: string | null;
}
const PRODUCTS: Record<string, string> = {
  ads_sp: 'Sponsored Products',
  ads_sb: 'Sponsored Brands',
  ads_sd: 'Sponsored Display',
};
const PARTS: Record<string, string> = {
  campaign: 'campaigns',
  campaign_placement: 'placements',
  target: 'targets',
  targeting: 'targets',
  search_term: 'search terms',
  advertised_product: 'advertised products',
  purchased_product: 'purchased products',
  ad: 'ads',
};
const NAMES: Record<string, string> = {
  ads_portfolio: 'Portfolios',
  ext_product_details: 'Product details from Keepa',
  sp_orders: 'Orders',
  sp_returns: 'Returns',
  sp_listings: 'Listings',
  sp_catalog_items: 'Product catalog (titles, images, variations)',
  sp_settlements: 'Settlements',
  sp_sales_traffic: 'Sales and traffic',
  sp_ba_search_terms: 'Brand Analytics search terms',
  sp_ba_catalog_performance: 'Brand Analytics catalog performance',
  sp_search_query_performance: 'Search query performance',
  vc_sales: 'Vendor sales',
  vc_sales_traffic: 'Vendor traffic',
};
export function reportName(job: string): string {
  if (NAMES[job]) return NAMES[job];
  const product = Object.keys(PRODUCTS).find((p) => job.startsWith(p + '_'));
  if (!product) return job.replaceAll('_', ' ');
  const part = job.slice(product.length + 1);
  return `${PRODUCTS[product]} ${PARTS[part] ?? part.replaceAll('_', ' ')}`;
}
const BLOCKED: Record<string, string> = {
  needs_reauth: 'Amazon needs the account connected again',
  account_blocked: 'the account is paused or needs to be connected again',
  authorization_failed: 'Amazon needs the account connected again',
  access_denied: 'Amazon does not give this account access to this report',
  license_invalid: 'the Sellerinfra license is not active',
};
export function describeStatus(row: StatusRow, daysDone: number): string {
  const name = reportName(row.job);
  if (!row.enabled)
    return row.job === 'ext_product_details'
      ? `${name}: off. It turns on when a Keepa key is added.`
      : `${name}: off.`;
  if (row.blocked_reason) {
    if (getJob(row.job).blockedReason)
      return `${name}: off until its report format is confirmed with Amazon.`;
    if (row.blocked_reason.startsWith('waiting_for_source:'))
      return `${name}: waiting for another report to finish first.`;
    const why = BLOCKED[row.blocked_reason] ?? 'it needs a fix from support';
    return `${name}: paused, needs attention. ${why[0]!.toUpperCase()}${why.slice(1)}.`;
  }
  if (row.status === 'running' || row.status === 'waiting' || row.status === 'queued') {
    const step =
      row.step === 'waiting_for_amazon'
        ? 'waiting for Amazon to prepare a report'
        : row.step === 'downloading' || row.step === 'parsing' || row.step === 'loading'
          ? 'loading a report'
          : 'starting';
    return `${name}: downloading, ${step}. ${daysDone} days done so far.`;
  }
  if (row.status === 'failed')
    return `${name}: the last attempt failed and will be retried automatically. ${daysDone} days done so far.`;
  const through = row.cursor_end ? ` through ${addDays(row.cursor_end, -1)}` : '';
  const next = row.next_due_at
    ? ` Next update ${row.next_due_at.slice(0, 16).replace('T', ' ')} UTC.`
    : '';
  return `${name}: up to date${through}, ${daysDone} days available.${next}`;
}
const addDays = (date: string, n: number) =>
  new Date(+new Date(date + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
