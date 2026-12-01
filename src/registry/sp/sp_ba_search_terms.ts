import { sellerJob } from './factory';
import { period, fields } from './fields';
export default sellerJob('sp_ba_search_terms', {
  columns: {
    ...period,
    ...fields('department_name search_term clicked_asin'),
    ...fields('search_frequency_rank click_share_rank', 'bigint'),
    ...fields('click_share conversion_share', 'numeric'),
  },
  key: ['period_start', 'period_end', 'department_name', 'search_term', 'clicked_asin'],
  reportType: 'GET_BRAND_ANALYTICS_SEARCH_TERMS_REPORT',
  partitionKind: 'week',
  schedule: 'weekly',
  windowDays: 7,
  lookbackDays: 49,
  jsonPaths: ['$.dataByDepartmentAndSearchTerm.*'],
  options: { reportPeriod: 'WEEK' },
});
