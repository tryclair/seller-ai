# Report jobs

Each job has one contract file. Keys also start with `account_id`.

History below is the configured fetch policy. It is not a promise that Amazon has data for every date.

| Job                                                                              | Account | History days | Window days | Key                                                                        | State                 |
| -------------------------------------------------------------------------------- | ------- | -----------: | ----------: | -------------------------------------------------------------------------- | --------------------- |
| [ads_sp_campaign](../src/registry/ads/ads_sp_campaign.ts)                        | ads     |           95 |          30 | report_date, campaign_id                                                   | Enabled               |
| [ads_sp_campaign_placement](../src/registry/ads/ads_sp_campaign_placement.ts)    | ads     |           95 |          30 | report_date, campaign_id, placement_classification                         | Enabled               |
| [ads_sp_target](../src/registry/ads/ads_sp_target.ts)                            | ads     |           95 |          10 | report_date, campaign_id, ad_group_id, keyword_id, match_type              | Enabled               |
| [ads_sp_search_term](../src/registry/ads/ads_sp_search_term.ts)                  | ads     |           65 |          10 | report_date, campaign_id, ad_group_id, keyword_id, match_type, search_term | Enabled               |
| [ads_sp_advertised_product](../src/registry/ads/ads_sp_advertised_product.ts)    | ads     |           95 |          10 | report_date, campaign_id, ad_group_id, ad_id, asin                         | Enabled               |
| [ads_sb_campaign](../src/registry/ads/ads_sb_campaign.ts)                        | ads     |           60 |          30 | report_date, campaign_id                                                   | Enabled               |
| [ads_sb_campaign_placement](../src/registry/ads/ads_sb_campaign_placement.ts)    | ads     |           60 |          30 | report_date, campaign_id, placement_classification                         | Enabled               |
| [ads_sb_ad](../src/registry/ads/ads_sb_ad.ts)                                    | ads     |           60 |          30 | report_date, campaign_id, ad_group_id, ad_id                               | Enabled               |
| [ads_sb_search_term](../src/registry/ads/ads_sb_search_term.ts)                  | ads     |           60 |          30 | report_date, campaign_id, ad_group_id, keyword_id, match_type, search_term | Enabled               |
| [ads_sb_targeting](../src/registry/ads/ads_sb_targeting.ts)                      | ads     |           60 |          30 | report_date, campaign_id, ad_group_id, target_identity, match_type         | Enabled               |
| [ads_sb_purchased_product](../src/registry/ads/ads_sb_purchased_product.ts)      | ads     |           60 |          30 | report_date, campaign_id, ad_group_id, asin, attribution_type              | Contract check needed |
| [ads_sd_campaign](../src/registry/ads/ads_sd_campaign.ts)                        | ads     |           60 |          30 | report_date, campaign_id                                                   | Enabled               |
| [ads_sd_advertised_product](../src/registry/ads/ads_sd_advertised_product.ts)    | ads     |           60 |          30 | report_date, campaign_id, ad_group_id, ad_id, asin                         | Enabled               |
| [ads_sd_targeting](../src/registry/ads/ads_sd_targeting.ts)                      | ads     |           60 |          30 | report_date, campaign_id, ad_group_id, targeting_id                        | Enabled               |
| [sp_orders](../src/registry/sp/sp_orders.ts)                                     | seller  |          729 |          30 | amazon_order_id, order_item_id                                             | Enabled               |
| [sp_returns](../src/registry/sp/sp_returns.ts)                                   | seller  |           59 |          30 | return_event_id                                                            | Contract check needed |
| [sp_listings](../src/registry/sp/sp_listings.ts)                                 | seller  |            0 |          30 | seller_sku                                                                 | Enabled               |
| [sp_catalog_items](../src/registry/sp/sp_catalog_items.ts)                       | seller  |            0 |           1 | asin, marketplace_id                                                       | Enabled               |
| [sp_settlements](../src/registry/sp/sp_settlements.ts)                           | seller  |           89 |          30 | settlement_id, source_line                                                 | Enabled               |
| [sp_sales_traffic](../src/registry/sp/sp_sales_traffic.ts)                       | seller  |          729 |           1 | report_date, parent_asin, child_asin                                       | Enabled               |
| [sp_ba_search_terms](../src/registry/sp/sp_ba_search_terms.ts)                   | seller  |           49 |           7 | period_start, period_end, department_name, search_term, clicked_asin       | Enabled               |
| [sp_ba_catalog_performance](../src/registry/sp/sp_ba_catalog_performance.ts)     | seller  |           49 |           7 | period_start, period_end, asin                                             | Enabled               |
| [sp_search_query_performance](../src/registry/sp/sp_search_query_performance.ts) | seller  |           49 |           7 | period_start, period_end, asin, search_query                               | Enabled               |
| [vc_sales](../src/registry/sp/vc_sales.ts)                                       | vendor  |         1460 |          14 | report_date, asin, distributor_view                                        | Enabled               |
| [vc_sales_traffic](../src/registry/sp/vc_sales_traffic.ts)                       | vendor  |         1460 |          14 | report_date, asin                                                          | Enabled               |
| [ads_portfolio](../src/registry/ads_portfolio.ts)                                | ads     |            0 |           1 | portfolio_id                                                               | Enabled               |
| [ext_product_details](../src/registry/ext_product_details.ts)                    | ads     |            0 |           1 | asin, domain                                                               | Needs Keepa key       |

## Notes

- Ads reports use stable IDs. Names stay as labels.
- Ads total spend uses campaign reports only.
- Order rows use the order line ID. P&L groups them by order and SKU.
- Brand Analytics search terms keep department and clicked ASIN in the key.
- Vendor sales keep the distributor view. Do not add both views together.
- Settlements keep valid repeated lines. A newer document replaces its full stable settlement.
- Listings and portfolios are complete current snapshots.
- Keepa merges only its fixed ASIN/domain inputs.
- Only typed columns are stored. The raw report stays in R2; add a column and replay to load an unmapped field.
- Return identity and SB purchased-product contracts stay blocked. Add a real fixture before clearing those source-code blocks.

## Source references

The initial Ads fields were ported from the existing Clair report contracts.
Current SP-API date rules and schemas were checked against these primary sources:

- [Amazon report types and source schemas](https://developer-docs.amazon.com/sp-api/docs/report-type-values-analytics)
- [Amazon order report fields](https://developer-docs.amazon.com/sp-api/docs/report-type-values-order)
- [Vendor sales schema](https://github.com/amzn/selling-partner-api-models/blob/main/schemas/reports/vendorSalesReport.json)
- [Cloudflare Workflow limits](https://developers.cloudflare.com/workflows/reference/limits/)

Live account tests are still required. Local fixtures prove engine behavior, not API entitlement.
