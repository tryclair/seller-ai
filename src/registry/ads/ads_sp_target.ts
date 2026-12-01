import { adsJob } from './factory';
export default adsJob({
  name: 'ads_sp_target',
  type: 'SP_TARGET',
  key: ['report_date', 'campaign_id', 'ad_group_id', 'keyword_id', 'match_type'],
  group: ['targeting'],
});
