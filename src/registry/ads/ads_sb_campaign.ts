import { adsJob } from './factory';
export default adsJob({
  name: 'ads_sb_campaign',
  type: 'SB_CAMPAIGN',
  key: ['report_date', 'campaign_id'],
  group: ['campaign'],
});
