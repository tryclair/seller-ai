import { sellerJob } from './factory';
import { sales } from './fields';
import { mapSalesTraffic } from './mappers';
export default sellerJob('sp_sales_traffic', {
  // v2: plain UTC dates. v1 asked for two calendar days per day and stored their sum.
  version: 2,
  columns: sales,
  key: ['report_date', 'parent_asin', 'child_asin'],
  reportType: 'GET_SALES_AND_TRAFFIC_REPORT',
  lookbackDays: 729,
  windowDays: 1,
  lagDays: 2,
  refreshDays: 7,
  jsonPaths: ['$.salesAndTrafficByDate.*', '$.salesAndTrafficByAsin.*'],
  options: { dateGranularity: 'DAY', asinGranularity: 'CHILD' },
  mapper: mapSalesTraffic,
});
