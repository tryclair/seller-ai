import { adsJob } from './factory';
export default adsJob({
  name: 'ads_sb_ad',
  type: 'SB_AD',
  key: ['report_date', 'campaign_id', 'ad_group_id', 'ad_id'],
  group: ['ads'],
});
