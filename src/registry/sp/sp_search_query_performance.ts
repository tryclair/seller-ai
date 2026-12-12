import { sellerJob } from './factory';
import { period, fields } from './fields';
import { mapAnalytics } from './mappers';
export default sellerJob('sp_search_query_performance', {
  // v2: Sunday-to-Saturday weeks as plain UTC dates. v1 sent Saturday or Sunday ends.
  version: 2,
  columns: {
    ...period,
    ...fields('asin search_query'),
    ...fields(
      'search_query_score search_query_volume total_query_impression_count asin_impression_count total_click_count asin_click_count total_cart_add_count asin_cart_add_count total_purchase_count asin_purchase_count',
      'bigint',
    ),
    ...fields(
      'asin_impression_share total_click_rate asin_click_share asin_cart_add_share asin_purchase_share',
      'numeric',
    ),
  },
  key: ['period_start', 'period_end', 'asin', 'search_query'],
  reportType: 'GET_BRAND_ANALYTICS_SEARCH_QUERY_PERFORMANCE_REPORT',
  partitionKind: 'week',
  schedule: 'weekly',
  windowDays: 7,
  lookbackDays: 49,
  jsonPaths: ['$.dataByAsin.*'],
  dependencies: ['sp_listings'],
  options: { reportPeriod: 'WEEK' },
  mapper: mapAnalytics,
});
