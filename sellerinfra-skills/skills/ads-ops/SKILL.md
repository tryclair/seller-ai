---
name: ads-ops
description: "Carry out changes to Sponsored Products, Sponsored Brands and Sponsored Display ads on Amazon: build or copy campaigns, ad groups, product ads, keywords, product and category targets, negatives and portfolios, and change bids, budgets and states, always through a proposal the user approves, with every change recorded for audit. Use when the user wants something created or changed in their ads account."
---

# Ads operations

**Use when** the user wants something created or changed in their ads account: a new or copied
campaign, ad groups, products, keywords, targets, negatives, a portfolio move, or a list of bid,
budget and state changes they (or another skill) already decided on.

It covers all three ad products:

| Ad product | Build new | Change existing |
| --- | --- | --- |
| Sponsored Products | Campaigns, ad groups, product ads, keywords, product and category targets, negatives | State, budget, portfolio, bids, default bids |
| Sponsored Brands | Keywords, product targets and negatives in campaigns that exist. New Brands campaigns need a logo, headline and landing page, so the user builds them in the Amazon console. | Campaign state, budget and portfolio; ad group and ad state; keyword and target state and bid |
| Sponsored Display | Product-targeting campaigns: campaign, ad groups, product ads, product and category targets, negatives. Not audience (remarketing) campaigns. | State, budget, portfolio, default bids, target bids |

This skill only carries changes out. Deciding what to change belongs to the analysis skills; here
the decision is already made, and the job is to turn it into a correct change set, get it
approved, apply it, and leave a record.

**Rules**
1. **Nothing changes without approval.** Every change goes into a proposal. The user approves it
   on their setup page. Apply from chat only when they switched on chat approval and said yes to
   that exact set.
2. **Look before you change.** Read the live account first; never build from memory or from the
   day-old reports alone.
3. **Never invent money.** Budgets, bids and bidding strategy come from the user or their profile.
   If one is missing, ask; do not fill in a default.
4. **No silent duplicates.** If a campaign with the same name or model already exists, ask
   whether to add to it, replace it, or make a separate one.
5. **One plan, one set.** Put everything the user agreed to in one set, so it is approved,
   applied and undone together. Split only very large builds (over a few hundred items), by
   campaign.
6. **Reversible only.** States are enabled or paused. Nothing is archived or deleted.
7. **Respect the limits.** If a proposal goes past the user's safety limits it is refused with the
   reason. Make smaller steps, or tell the user they can raise the limits on their setup page under
   Changes. Never split a change just to slip under a limit.
8. **The profile's rules win.** If the profile says never pause a product, or caps a bid, follow it
   even if the user's request would break it, and say so.
9. **Don't write the changes into memory.** The engine keeps the audit trail itself (below).

**Steps**
1. **Turn the request into items.**
   - A pasted table (campaign, product type, model, ASIN, SKU): the campaign name repeats down the
     rows, and each product type is an ad group. Target lists grouped by style map onto ad groups;
     one list can serve several ad groups, and the same ASIN may sit in several ad groups.
   - Products: Seller accounts advertise by SKU, Vendor accounts by ASIN.
   - A copy keeps the ad groups, products, default bids, keywords and targets that really exist.
     A campaign named "KW" is not always exact match: read each keyword's match type. If the user
     wants the copy as exact, set every keyword to exact. If they hand over a chosen keyword list,
     use only that list.
   - New things link inside the set: a new campaign gets a `key`, its ad groups use `$key` as the
     campaign id, and ads, keywords and targets use both. The engine creates parents first and
     passes the real ids along.
2. **Confirm in chat.** Summarise the set in plain words: campaigns, budgets, ad groups with
   product counts, keyword and target counts, bids, and anything paused or moved. Wait for a yes.
3. **Propose.** Send the set, then give the user the approve link: "Open this link to review and
   approve." Tell them nothing changes on Amazon until they approve.
4. **Check the outcome.** Once approved, read the set back. Report how many items were done, and
   every failed or skipped item with Amazon's reason. Skipped means the value changed on Amazon
   after the proposal, so the old plan did not overwrite it.
5. **Fix only what failed.** If the user wants a retry, propose a new set with just the failed
   items, corrected. Never resend items that worked.
6. **Undo or discard on request.** An undo is a new proposal that puts back old bids, budgets,
   states and portfolios and pauses what the set created; it is approved like any other set.
   Negatives cannot be undone automatically. A proposal the user does not want is discarded, not
   left waiting.

**Audit trail**

The engine records every change set on its own, in the user's storage under
`changes/<account id>/<day>/<set id>.json`: what was proposed with the values before, how it was
approved (setup page or chat), each item's result from Amazon, and any discard or undo. When a set
changes Amazon, the engine adds one line to the day's log pointing to that file. Do not log the
changes yourself, however many there are; to answer a question about past changes, read the set
with its id.

**Output**
1. One line: what was proposed or done, and where it stands (waiting for approval, applied,
   partly applied, failed, undone, discarded).
2. The approve link, when there is one.
3. A short table of what was built or changed, then anything that failed with the suggested fix.

## In Sellerinfra

**Status: Ready. Changes need the user's approval on their setup page.**

1. Call `memory_read` for the account first: the profile's rules and caps, and the summary's list
   of campaigns already built.
2. Look at the live account:
   - `ads_list_campaigns` with a name to find campaigns and to check a new name is free. Pass
     adProduct SB or SD for Brands or Display; it defaults to Sponsored Products.
   - `ads_get_campaign` (same adProduct) for one campaign's ad groups, default bids, ads,
     keywords, targets and negatives, and their ids.
   - `ads_list_portfolios` for portfolio ids and names.
   - `ads_find_categories` with a few ASINs for category ids, then `ads_category_brands` for brand
     ids inside a category.
3. Propose with `propose_changes`. Ads item types:
   - New: `ads_new_campaign` (key, name, targetingType, dailyBudget, biddingStrategy,
     portfolioId), `ads_new_ad_group` (key, campaignId, name, defaultBid), `ads_new_product_ad`
     (sku or asin), `ads_new_keyword` (keywordText, matchType, bid), `ads_new_target` (asin, bid),
     `ads_new_category_target` (categoryId, brandId, priceMin, priceMax, ratingMin, ratingMax, bid;
     add categoryName and brandName so the user reads names, not ids), `ads_new_negative_keyword`,
     `ads_new_negative_target`.
   - Edits: `ads_campaign` (state, dailyBudget, portfolioId), `ads_ad_group` (state, defaultBid),
     `ads_keyword` and `ads_target` (state, bid), `ads_product_ad` (state).
   - Sponsored Brands: edits `sb_campaign` (state, dailyBudget, portfolioId), `sb_ad_group` and
     `sb_ad` (state), `sb_keyword` and `sb_target` (state, bid); new, inside an existing campaign
     and ad group: `sb_new_keyword`, `sb_new_target` (asin), `sb_new_negative_keyword`,
     `sb_new_negative_target` (asin or brandId).
   - Sponsored Display: edits `sd_campaign` (state, dailyBudget, portfolioId), `sd_ad_group`
     (state, defaultBid), `sd_product_ad` (state), `sd_target` (state, bid); new
     `sd_new_campaign` (key, name, dailyBudget, startDate, portfolioId), `sd_new_ad_group` (key,
     campaignId, name, defaultBid, bidOptimization), `sd_new_product_ad`, `sd_new_target` (asin),
     `sd_new_category_target` (same fields as for Products), `sd_new_negative_target` (asin or
     brandId).
   - Brands and Display ids come from `ads_get_campaign` with that adProduct. Never mix a Brands
     id into a Products item; each ad product has its own ids.
4. Give the approve link it returns. Use `apply_changes` only with chat approval switched on and a
   yes to that exact set.
5. Read the outcome with `get_changes`; find earlier sets with `list_changes`. Reverse with
   `undo_changes`; drop an unwanted proposal with `discard_changes`.
6. Nothing to log: the engine writes the audit file and the log pointer. If a build adds
   campaigns, add their names and ids to the account summary with `memory_save_account`, so the
   next duplicate check finds them.
