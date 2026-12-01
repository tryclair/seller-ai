import { sellerJob } from './factory';
import { sales } from './fields';
import { mapSalesTraffic } from './mappers';
export default sellerJob('sp_sales_traffic', {
  columns: sales,
  key: ['report_date', 'parent_asin', 'child_asin'],
  reportType: 'GET_SALES_AND_TRAFFIC_REPORT',
  lookbackDays: 729,
  windowDays: 1,
  lagDays: 2,
  refreshDays: 7,
  jsonPaths: ['$.salesAndTrafficByAsin.*'],
  options: { dateGranularity: 'DAY', asinGranularity: 'CHILD' },
  mapper: mapSalesTraffic,
});
