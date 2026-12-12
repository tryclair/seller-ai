import { sellerJob } from './factory';
import { c } from '../types';
import { period, fields } from './fields';
import { mapAnalytics } from './mappers';
export default sellerJob('sp_ba_catalog_performance', {
  // v2: Sunday-to-Saturday weeks as plain UTC dates. v1 sent Saturday or Sunday ends.
  version: 2,
  columns: {
    ...period,
    ...fields('asin'),
    ...fields('impression_count click_count cart_add_count purchase_count', 'bigint'),
    ...fields(
      'impression_median_price_amount clicked_median_price_amount cart_added_median_price_amount purchase_median_price_amount search_traffic_sales click_rate conversion_rate',
      'numeric',
    ),
    search_traffic_sales: c('numeric', 'searchTrafficSales.amount'),
  },
  key: ['period_start', 'period_end', 'asin'],
  reportType: 'GET_BRAND_ANALYTICS_SEARCH_CATALOG_PERFORMANCE_REPORT',
  partitionKind: 'week',
  schedule: 'weekly',
  windowDays: 7,
  lookbackDays: 49,
  jsonPaths: ['$.dataByAsin.*'],
  options: { reportPeriod: 'WEEK' },
  mapper: mapAnalytics,
});
