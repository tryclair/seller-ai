import { adsJob } from './factory';
export default adsJob({
  name: 'ads_sp_campaign',
  type: 'SP_CAMPAIGN',
  key: ['report_date', 'campaign_id'],
  group: ['campaign'],
});
