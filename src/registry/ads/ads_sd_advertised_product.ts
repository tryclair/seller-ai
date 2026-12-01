import { adsJob } from './factory';
export default adsJob({
  name: 'ads_sd_advertised_product',
  type: 'SD_ADVERTISED_PRODUCT',
  key: ['report_date', 'campaign_id', 'ad_group_id', 'ad_id', 'asin'],
  group: ['advertiser'],
});
