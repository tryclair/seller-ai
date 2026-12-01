---
name: support-case-writer
description: "Support case writer. Use when the user needs to write to Amazon: a Seller Support case, an appeal, a plan of action, a Brand Registry complaint, or an escalation to an account manager."
---

# Support case writer

**Use when** the user needs to write to Amazon: a Seller Support case, an appeal, a plan of action, a Brand Registry complaint, or an escalation to an account manager.

**Gather first**
- The issue and the affected ASINs.
- The business impact, using real numbers (revenue before and after, units, days).
- What has already been tried, with case IDs.
- The audience.
- Whether this is a first contact, a follow-up, or an escalation.

**Structure**
1. **Theme label.** One quantified line. Example: "Listing suppression: 47 ASINs blocked — $12,400/month revenue impact."
2. **Status.** Example: "Open — 14 days unresolved since case <id>."
3. **Key takeaway.** One or two factual sentences with numbers.
4. **Metrics bridge.** Connect the outcome to its cause and the root cause. Example: "Revenue fell 18%, from $22K to $18K, because 47 ASINs lost Buy Box eligibility after suppression on <date>, caused by <root cause>."
5. **Situation.** Timeline, the exact ASINs, the policy area, and how the problem was found.
6. **Actions taken.** Cases opened, files uploaded, appeals made, and any blockers hit.
7. **Result.** What is resolved, what remains, and what revenue has been recovered or lost. Be honest about what failed.
8. **Insight.** The pattern or root cause. Example: "All 47 child ASINs fail on one missing parent-level attribute."
9. **Next steps.** Corrective actions, prevention, and timeline.
10. **The ask.** Make it specific. Examples: reinstate these ASINs based on the file uploaded on this date; escalate after N failed attempts; confirm the root cause.

**Writing rules**
- Use active voice. Start with the subject.
- No metaphors. Write "revenue fell 18%", not "sales are dying".
- No speculation. Write "coincided with", not "Amazon might".
- Quantify everything.
- Frame around customer impact.
- Own any part of the problem that was ours.
- Show the depth of the root-cause analysis.
- Be transparent about what failed.
- If Amazon is wrong, disagree respectfully and back it with evidence.

**Adjust for the audience**

| Audience | Emphasis |
|---|---|
| Seller Support | Simple and complete; cite the policy |
| Account Health | Corrective and preventive actions |
| Brand Registry | Ownership and trademark details |
| Account manager | Strategic, with growth figures |
| Escalation | Prior case IDs and cumulative impact |

**Output**
- Copy-paste-ready text.
- An offer to adjust the tone.
- Any data gaps flagged before the case is sent.

## In Sellerinfra

**Status: Ready. The data is synced.**

1. Call `memory_read` for the account first. Use the targets and costs in its profile; if one is not set, use the default and say so once. If it returns a `nextStep`, do that first.
2. Check `sync_status` and `source_freshness` for the data you need. A missing day is a gap, not zero. Say so when recent days are still changing.
3. Find the data here:
   - Total sales: `sales_daily` for a Seller account (by day and ASIN, with sessions, conversion and Buy Box share), or `vc_sales` and `vc_sales_traffic` for a Vendor account. Join ads to sales through `business_key`. Use it for before-and-after numbers.
   - `orders_pnl` for order-level revenue after Amazon fees, `fees` for fees per order and SKU, and `sp_settlements` for settlement lines.
   - `ads_daily` for spend and ad sales by day and campaign. It is the only safe source for total spend; never add spend across report grains.
   - The account's daily log (`memory_history`) for what was already tried and case IDs.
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
