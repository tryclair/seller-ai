import { adsJob } from './factory';
export default adsJob({
  name: 'ads_sp_campaign_placement',
  type: 'SP_CAMPAIGN_PLACEMENT',
  key: ['report_date', 'campaign_id', 'placement_classification'],
  group: ['campaignPlacement'],
});
