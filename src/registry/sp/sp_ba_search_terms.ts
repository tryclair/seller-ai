import { sellerJob } from './factory';
import { period, fields } from './fields';
export default sellerJob('sp_ba_search_terms', {
  // v2: Sunday-to-Saturday weeks as plain UTC dates. v1 sent Saturday or Sunday ends.
  version: 2,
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
  // Amazon now produces this report (the week dates were the cause of its failures), but it is
  // the whole marketplace: millions of rows a week. India's file passed the 512 MB / 240 s read
  // limit and a US download failed three times, so keep it off until reading is filtered to the
  // seller's own ASINs and models and split across steps.
  blockedReason:
    "Off until large reports are supported. Amazon's weekly search terms report covers the whole marketplace and is larger than the engine can read.",
});
