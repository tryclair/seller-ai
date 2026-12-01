import source from './source-contracts.json';
import { c, defineJob } from '../types';
import type { Column, Row } from '../../types';
export interface AdsDefinition {
  name: string;
  type: keyof typeof source;
  key: string[];
  group: string[];
}
const reportTypes: Record<string, string> = {
  SP_CAMPAIGN: 'spCampaigns',
  SP_CAMPAIGN_PLACEMENT: 'spCampaigns',
  SP_TARGET: 'spTargeting',
  SP_SEARCH_TERM: 'spSearchTerm',
  SP_ADVERTISED_PRODUCT: 'spAdvertisedProduct',
  SB_CAMPAIGN: 'sbCampaigns',
  SB_CAMPAIGN_PLACEMENT: 'sbCampaignPlacement',
  SB_AD: 'sbAds',
  SB_SEARCH_TERM: 'sbSearchTerm',
  SB_TARGETING: 'sbTargeting',
  SB_ADVERTISED_PRODUCT: 'sbPurchasedProduct',
  SD_CAMPAIGN: 'sdCampaigns',
  SD_ADVERTISED_PRODUCT: 'sdAdvertisedProduct',
  SD_TARGETING: 'sdTargeting',
};
export function adsJob(spec: AdsDefinition) {
  const { name } = spec;
  const original = source[spec.type],
    columns = structuredClone(original.fields) as Record<string, Column>,
    requestColumns = [...original.columns];
  const product = name.split('_')[1]!,
    sp = product === 'sp',
    placement = name.endsWith('_placement');
  columns.report_date = c('date', 'date');
  columns.campaign_id = c('text', 'campaignId');
  columns.currency = c('text', 'campaignBudgetCurrencyCode', 'currency');
  if (!placement) {
    columns.orders = c(
      'bigint',
      sp ? 'purchases14d' : spec.type === 'SB_ADVERTISED_PRODUCT' ? 'orders14d' : 'purchases',
    );
    columns.units = c(
      'bigint',
      sp
        ? 'unitsSoldClicks14d'
        : spec.type === 'SB_ADVERTISED_PRODUCT'
          ? 'unitsSold14d'
          : spec.type === 'SD_ADVERTISED_PRODUCT'
            ? 'unitsSoldClicks'
            : 'unitsSold',
    );
    if (spec.type !== 'SB_ADVERTISED_PRODUCT')
      columns.spend = c('numeric', sp ? 'spend' : 'cost', sp ? 'cost' : 'spend');
    columns.sales = c(
      'numeric',
      sp
        ? 'sales14d'
        : spec.type === 'SD_ADVERTISED_PRODUCT'
          ? 'salesClicks'
          : spec.type === 'SB_ADVERTISED_PRODUCT'
            ? 'sales14d'
            : 'sales',
    );
    if (sp && !requestColumns.includes('purchases14d')) requestColumns.push('purchases14d');
    if (spec.type === 'SP_CAMPAIGN') columns.units = c('bigint', 'unitsSoldClicks14d');
  }
  if (spec.type === 'SB_TARGETING') columns.target_identity = c('text', 'target_identity');
  for (const field of ['impressions', 'clicks', 'spend', 'cost'])
    if (columns[field]) columns[field]!.required = true;
  for (const [key, col] of Object.entries(columns)) if (!col.source?.length) col.source = [key];
  return defineJob({
    name,
    version: 1,
    accountKind: 'ads',
    provider: 'ads',
    acquisition: 'report',
    schedule: 'daily',
    partitionKind: 'day',
    // Amazon keeps about 65 days of SP search terms and returns an empty report for older
    // dates instead of an error. Other SP reports keep 95 days.
    lookbackDays: spec.type === 'SP_SEARCH_TERM' ? 65 : sp ? 95 : 60,
    // Row-level SP reports run to hundreds of thousands of rows a month, more than one
    // Workflow step can parse. Ten days keeps each report under the decode limit.
    windowDays: ['SP_TARGET', 'SP_SEARCH_TERM', 'SP_ADVERTISED_PRODUCT'].includes(spec.type)
      ? 10
      : 30,
    lagDays: 1,
    refreshDays: 30,
    write: 'window',
    columns,
    key: spec.key,
    dateColumn: 'report_date',
    reportType: reportTypes[spec.type],
    adProduct: sp
      ? 'SPONSORED_PRODUCTS'
      : product === 'sb'
        ? 'SPONSORED_BRANDS'
        : 'SPONSORED_DISPLAY',
    groupBy: spec.group,
    requestColumns,
    format: 'json',
    jsonPaths: ['$.*'],
    dependencies: [],
    description: `Daily ${name.replaceAll('_', ' ')}. Currency is per account; attribution follows requested source fields.`,
    blockedReason:
      name === 'ads_sb_purchased_product'
        ? 'Enable after a real SB purchased-product report confirms its fields and attribution key.'
        : undefined,
    mapper: (raw: Row) =>
      spec.type === 'SB_TARGETING'
        ? {
            ...raw,
            target_identity:
              raw.targetingId != null
                ? `target:${raw.targetingId}`
                : raw.keywordId != null
                  ? `keyword:${raw.keywordId}`
                  : null,
          }
        : raw,
  });
}
