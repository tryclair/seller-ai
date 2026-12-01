---
name: listing-image-set
description: "Full listing image set. Use when the user wants every image slot on a listing created or refreshed."
---

# Full listing image set

**Use when** the user wants every image slot on a listing created or refreshed.

**Choosing a product.** If the user wants you to find one, scan category results. Pick the listing with the fewest images, the weakest main image, or the biggest gap between its sales strength (reviews and rank) and its image quality. Explain the pick.

**Needs**
- The listing: image count, current main image, bullets, price, rating, rank.
- Page-1 competitors: their image counts, dominant angles, and whether they use lifestyle images and infographics.

**Steps**
1. Build a gap table of current vs recommended:
   - Image count: aim for 7–9.
   - Main image quality.
   - Lifestyle images: 2–3.
   - Infographics: at least 1.
   - A close-up.
   - A secondary angle.
2. Generate six images from the product's own photos, two at a time:

   | Slot | Image | Brief | Purpose |
   |---|---|---|---|
   | 1 | Main | 3/4 hero on pure white, per the `compliant-main-image` skill | Depth versus flat competitor shots |
   | 2 | Lifestyle — use | The product in its natural use scene | Emotional connection |
   | 3 | Infographic | Product centred with clean callouts for 4–5 features from the real bullets | Answers "why this one?" at a glance |
   | 4 | Close-up | Detail or texture, shallow depth of field, warm light | Trust |
   | 5 | Lifestyle — flat lay | Overhead styled scene with complementary items; works on mobile | Brand story |
   | 6 | Secondary | Alternate angle on white | Reassurance |

3. If a generation fails, retry once with a simpler brief.

**Output**
1. The gap table.
2. Image 1 shown side by side with the current main image.
3. Images 2–6, each with its strategy.
4. A summary table: slot, type, purpose.
5. The missing slots for a 9-image set: scale reference, how-to-use, comparison chart, seasonal or gift image.

**Rule:** main-image briefs never describe the product. Infographic text comes only from the real bullets.

## In Sellerinfra

**Status: Partly ready.** This skill writes concepts, briefs and prompts. If the app can create or edit images, use it for the concepts; if not, hand over the briefs and say so once.

1. Call `memory_read` for the account first. Use the targets and costs in its profile; if one is not set, use the default and say so once. If it returns a `nextStep`, do that first.
2. Check `sync_status` and `source_freshness` for the data you need. A missing day is a gap, not zero. Say so when recent days are still changing.
3. Find the data here:
   - Keepa (an integration): `ext_product_details` holds the user's own products (title, brand, images, stats). For any other ASIN, offers, sellers or categories, use `integration_call` with `keepa`; it spends Keepa tokens.
   - The live product page, when the app can open web pages. Otherwise ask the user for a screenshot or link.
   - `sales_daily` for price, sessions and conversion.
   - If an integration this needs is not connected, send a `setup_page_link` with page `integrations` and say in one sentence what it adds.
4. Run read-only SQL with `query`, filtered by `account_id` or `business_key`. Never add money across currencies.
5. Never change anything on Amazon on your own. When the user agrees with your plan, put the ad or listing changes into one set with `propose_changes` and give them the approve link it returns. They approve on their setup page.
6. When done, add a 2 to 5 line entry with `memory_log`: what you checked, the key numbers, what you recommended. If the picture of the account changed, update the summary with `memory_save_account`.

<!-- shared:start -->

## Shared rules for every skill
1. **Lead with the number.** Open with a headline sentence that contains the key figures. Then a status colour, then tables. Rank actions by dollar impact. Finish with any ready-to-paste text.
2. **Work in revenue order.** Go top-down by revenue. Every flag carries a dollar figure.
3. **State the targets.** If the user hasn't given targets, use TACoS 10%, ROAS 4× and ACoS 30%, and say so.
4. **Use real numbers.** Write "$9.97, down 18% from $12.17", not "price fell".
5. **Propose, don't publish.** Listing changes are staged for human approval.
6. **Read data by what it contains, not by its name.** If the ideal source is missing, use a proxy and say so once.
7. **Never invent facts.** That covers certifications, awards, origin claims and pack counts.
8. **The user's profile wins.** Targets, costs and rules saved in the account profile replace the defaults and thresholds below.
9. **Negatives need evidence.** Never negate, pause or cut a relevant term on fewer than 30 clicks. Never add a negative phrase on model numbers or spec words.
10. **Money is in the account's currency.** The dollar thresholds below are written for US accounts. For another currency, scale them to a sensible local amount, state the value you used once, and never add amounts across currencies.

## Threshold reference

| Area | Values |
|---|---|
| Account health | ODR 1%; late shipment 4%; pre-fulfilment cancellation 2.5%; valid tracking 95%; on-time delivery 90%; rating 200+. Warn at 50% of a threshold, critical at 80%. |
| Buy Box | Investigate under 95% or any weekly decline. A drop of 10 points or more is serious. |
| Returns | 5% is a concern; ratings use 3 / 5 / 8% bands; scale images cut not-as-described returns 10–20%. |
| Search terms | Promote: 3+ orders, ACoS under target, 10+ clicks. Negate: 30+ clicks with zero orders. Negative phrase: ACoS at 2× target or more. |
| Campaigns | ACoS over 30%; budget used over 90%; zero-sale at over $10 spend; dead at under 10 impressions a day; 14+ days at ACoS over 100%. |
| Bids | Break-even = conversion rate × order value × target ACoS. Overbid above 1.2×; underbid below 0.5×. Promote at CPC × 1.15. |
| Structure | Top-5 campaign spend share: over 80% concentrated, 60–80% moderate. Over 100 campaigns is too many. Budget use under 30% is low. |
| Ad dependency | Under 30%, 30–60%, 60–80%, over 80%. TACoS over 15% marks an organic opportunity. |
| Sponsored Brands | CTR benchmark 0.30–0.80%; low under 0.20%; ACoS over 50% is red. |
| Inventory | Reorder under 30 days of cover; overstock bands at 90 / 180 / 270 days; ageing surcharge 2.5% a month past 180 days; storage over 10% of revenue; removal fee $0.97–1.79 per unit; liquidation returns 5–10%. |
| Forecast | Use the higher of 7- and 30-day velocity; inbound arrives in 14 days; 30-day lead time; watch at 1.5× acceleration. |
| Fees | Fees over 40% of price; settlement more than 10% above estimate. |
| Titles | 75 characters; critical over 100; Item Highlight up to 125 characters; batches of 20; no changes within 7 days of a peak. |
| Main image | Pure white; 85% or more fill; no text; 2000 px or larger; square. A test winner needs over 60% preference and under 10% confusion. |
| Sale events | Surge 2.5×; RED needs over $5K/month; coverage under 1.5 is tight; live audit capped at 25 ASINs. |

<!-- shared:end -->
