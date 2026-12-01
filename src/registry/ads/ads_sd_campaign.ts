import { adsJob } from './factory';
export default adsJob({
  name: 'ads_sd_campaign',
  type: 'SD_CAMPAIGN',
  key: ['report_date', 'campaign_id'],
  group: ['campaign'],
});
