import { adsJob } from './factory';
export default adsJob({
  name: 'ads_sb_search_term',
  type: 'SB_SEARCH_TERM',
  key: ['report_date', 'campaign_id', 'ad_group_id', 'keyword_id', 'match_type', 'search_term'],
  group: ['searchTerm'],
});
