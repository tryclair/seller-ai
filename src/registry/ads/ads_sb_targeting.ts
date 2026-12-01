import { adsJob } from './factory';
export default adsJob({
  name: 'ads_sb_targeting',
  type: 'SB_TARGETING',
  key: ['report_date', 'campaign_id', 'ad_group_id', 'target_identity', 'match_type'],
  group: ['targeting'],
});
