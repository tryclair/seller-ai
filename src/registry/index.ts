import ads_sp_campaign from './ads/ads_sp_campaign';
import ads_sp_campaign_placement from './ads/ads_sp_campaign_placement';
import ads_sp_target from './ads/ads_sp_target';
import ads_sp_search_term from './ads/ads_sp_search_term';
import ads_sp_advertised_product from './ads/ads_sp_advertised_product';
import ads_sb_campaign from './ads/ads_sb_campaign';
import ads_sb_campaign_placement from './ads/ads_sb_campaign_placement';
import ads_sb_ad from './ads/ads_sb_ad';
import ads_sb_search_term from './ads/ads_sb_search_term';
import ads_sb_targeting from './ads/ads_sb_targeting';
import ads_sb_purchased_product from './ads/ads_sb_purchased_product';
import ads_sd_campaign from './ads/ads_sd_campaign';
import ads_sd_advertised_product from './ads/ads_sd_advertised_product';
import ads_sd_targeting from './ads/ads_sd_targeting';
import sp_orders from './sp/sp_orders';
import sp_returns from './sp/sp_returns';
import sp_listings from './sp/sp_listings';
import sp_catalog_items from './sp/sp_catalog_items';
import sp_settlements from './sp/sp_settlements';
import sp_sales_traffic from './sp/sp_sales_traffic';
import sp_ba_search_terms from './sp/sp_ba_search_terms';
import sp_ba_catalog_performance from './sp/sp_ba_catalog_performance';
import sp_search_query_performance from './sp/sp_search_query_performance';
import vc_sales from './sp/vc_sales';
import vc_sales_traffic from './sp/vc_sales_traffic';
import ads_portfolio from './ads_portfolio';
import ext_product_details from './ext_product_details';
import { AppError } from '../errors';
export const REPORT_JOBS = [
  ads_sp_campaign,
  ads_sp_campaign_placement,
  ads_sp_target,
  ads_sp_search_term,
  ads_sp_advertised_product,
  ads_sb_campaign,
  ads_sb_campaign_placement,
  ads_sb_ad,
  ads_sb_search_term,
  ads_sb_targeting,
  ads_sb_purchased_product,
  ads_sd_campaign,
  ads_sd_advertised_product,
  ads_sd_targeting,
  sp_orders,
  sp_returns,
  sp_listings,
  sp_catalog_items,
  sp_settlements,
  sp_sales_traffic,
  sp_ba_search_terms,
  sp_ba_catalog_performance,
  sp_search_query_performance,
  vc_sales,
  vc_sales_traffic,
  ads_portfolio,
  ext_product_details,
];
export function getJob(name: string) {
  const job = REPORT_JOBS.find((j) => j.name === name);
  if (!job) throw new AppError('unknown_job', 'Unknown report job.', 404);
  return job;
}
