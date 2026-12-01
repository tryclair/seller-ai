import { adsJob } from './factory';
export default adsJob({
  name: 'ads_sb_campaign_placement',
  type: 'SB_CAMPAIGN_PLACEMENT',
  key: ['report_date', 'campaign_id', 'placement_classification'],
  group: ['campaignPlacement'],
});
