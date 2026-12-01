import { adsJob } from './factory';
export default adsJob({
  name: 'ads_sb_purchased_product',
  type: 'SB_ADVERTISED_PRODUCT',
  key: ['report_date', 'campaign_id', 'ad_group_id', 'asin', 'attribution_type'],
  group: ['purchasedAsin'],
});
