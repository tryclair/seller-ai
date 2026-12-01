---
name: sale-event-readiness
description: "Sale event readiness. Use when a sale event is coming up (Prime Day, Big Deal Days, a festive sale) and the user asks if they are ready."
---

# Sale event readiness

**Use when** a sale event is coming up (Prime Day, Big Deal Days, a festive sale) and the user asks if they are ready.

**Ask once, in one message**
- Event name and dates.
- Surge multiplier. Default to 2.5×.
- Whether deal submission is still open.
- Any ASINs with deals already submitted.

If deals are closed, the remaining levers are coupons, price, ads, inventory and listing quality.

**Severity rules (these bind every finding)**
1. **RED needs meaningful revenue.** That means over $5K a month for the ASIN, or impact across the whole account.
2. **Inbound stock downgrades.** If an ASIN is out of stock but inbound stock covers the surge, mark it AMBER: "confirm it arrives before <date>". Never mark it RED.
3. **No contradictions.** If the finding's own fix says "covered", "no action needed" or "should cover", it cannot be RED.
4. **Every RED and AMBER shows revenue at risk.**
5. **Group the small ones.** Out-of-stock ASINs under $5K a month go into one AMBER group: pause ads on them and restock when convenient.

## Phase 1 — whole catalog, from data

| # | Check | Rules |
|---|---|---|
| 1 | Account health | Rating under 200 or status not normal: RED. Any IP complaint: RED. Other violations: AMBER. |
| 2 | Stranded stock | Value = units × price. Auto-removal before the event on a product over $5K/month: RED. Removal already passed: AMBER (sunk cost). |
| 3 | Inventory survival | Daily velocity = 7-day units ÷ 7. Surge demand = velocity × multiplier × event days. Shortfall = surge − available. Coverage = available ÷ surge; under 1.5 is tight. Then apply the inbound and revenue rules. |
| 4 | Listing status | Merchant-fulfilled: AMBER. Inactive with FBA stock: RED if over $5K/month. |
| 5 | Conversion | ASINs over $1K revenue converting at under half the account average: AMBER. |
| 6 | Advertising | Not connected: RED. Otherwise, project surge spend against budgets and flag capped campaigns with the extra budget they need. |

## Phase 2 — live audit (25 ASINs at most)
Audit the deal ASINs, plus every RED from Phase 1, plus the top 15 by revenue.

| # | Check | What to look at |
|---|---|---|
| 7 | Listing health | Images, bullets, rating, reviews. Group identical gaps together. |
| 8 | Pricing | Current price vs the 60-day history (deal reference price), and the coupon plan. |
| 9 | Buy Box | Number of offers, who holds the Buy Box, competitor prices, order limits. |
| 10 | Promotion economics | Margin at the planned discount, before cost of goods. Always label it "before COGS". |
| 11 | Baseline | Keyword ranks, sales rank and competitor prices, for comparison during the event. Information only. |

## Before reporting
Re-check every RED:
- Is the revenue over $5K, or does it affect the whole account?
- Is the finding free of "covered" language?
- Is inbound stock still below the shortfall?

Downgrade any RED that fails a check.

## Report
- **Verdict:**
  - No reds: "Ready".
  - 1–2 reds: "Almost ready — fix N".
  - 3–5 reds: "Fix these before <date>".
  - More than 5: "Critical blockers".
- **Executive summary:** 3–5 sentences. Lead with the biggest revenue-at-risk item.
- **🔴 RED:** numbered and ranked by revenue at risk, not grouped by theme. Each item shows:
  - **Revenue at risk: $X/month**, in bold.
  - What's wrong.
  - Why it matters for this event.
  - The fix.
- **🟡 AMBER:** same format; the numbering continues.
- **🟢 GREEN:** grouped by category: account health, Buy Box, inventory, promotion economics (before COGS), listings, pricing.
- **Promotion plan:** exactly four columns — Priority, Product, Lever, Action. Keep each action to one sentence.
- **Data sanity notes:** for example, identical figures that came from different sources.
- **What we can't check:** deal status, inbound arrival dates, cost of goods.
- **Re-runs:** show what was fixed, still open, new, improved and worse since the last check.

**Rules**
- Rank by money. A $120K inventory risk outranks a $5K pricing issue, whatever their categories.
- The report may downgrade a severity but never upgrade one.
- A missing data source drops that check. It never fails the scan.

## In Sellerinfra

**Status: Partly ready.** Phase 1 needs stock levels, which are not synced yet. Ask the user for current stock on their top ASINs, or run the advertising and listing checks only and say so.

1. Call `memory_read` for the account first. Use the targets and costs in its profile; if one is not set, use the default and say so once. If it returns a `nextStep`, do that first.
2. Check `sync_status` and `source_freshness` for the data you need. A missing day is a gap, not zero. Say so when recent days are still changing.
3. Find the data here:
   - Total sales: `sales_daily` for a Seller account (by day and ASIN, with sessions, conversion and Buy Box share), or `vc_sales` and `vc_sales_traffic` for a Vendor account. Join ads to sales through `business_key`.
   - `ads_daily` for spend and ad sales by day and campaign. It is the only safe source for total spend; never add spend across report grains.
   - Sponsored Products reports `ads_sp_campaign`, `ads_sp_target`, `ads_sp_search_term`, `ads_sp_campaign_placement` and `ads_sp_advertised_product`.
   - `sp_listings` for SKU, ASIN (`asin1`), title (`item_name`), description, status, fulfilment channel, price and quantity. Bullets are not in it: take them from Keepa when it is connected, or ask the user to paste them.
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
