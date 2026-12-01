import { adsJob } from './factory';
export default adsJob({
  name: 'ads_sd_targeting',
  type: 'SD_TARGETING',
  key: ['report_date', 'campaign_id', 'ad_group_id', 'targeting_id'],
  group: ['targeting'],
});
