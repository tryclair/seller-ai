# Changes on Amazon

Claude can change ads and listings, but never on its own. It proposes a change set, the user
approves it, and the engine applies it, records every item's result, and can undo it.

## How it works

1. **Plan in chat.** Claude analyses, explains the plan in plain words, and the user agrees.
2. **Propose.** Claude calls `propose_changes` with typed changes (below). The engine:
   - reads the current value of everything it edits, live from Amazon;
   - checks the safety limits (largest bid change, budget increase, price change, set size);
   - for listings, asks Amazon to validate each change without saving it;
   - stores the set as **proposed** and returns a readable line per change plus a one-time
     link to approve it.
3. **Approve.** The user opens the link: the setup page's **Changes** view shows the before and
   after of every item, with Approve and Discard. If the user switched on "Let Claude apply after
   I say yes in chat" (Changes, Safety limits), Claude may call `apply_changes` after a clear yes
   to that exact set.
4. **Apply.** The engine re-reads anything it edits; items changed on Amazon since the proposal
   are skipped, so an old plan never overwrites new work. New campaigns go first, then ad groups,
   then ads, keywords, targets and negatives (each can refer to a new campaign or ad group as
   `$key`), then edits, then listings. Each item ends as done, failed (with Amazon's reason) or
   skipped. The set ends as applied, partly applied or failed.
5. **Undo.** `undo_changes`, or Undo on the page, proposes a new set that puts back old bids,
   budgets, statuses, prices and text, and pauses anything the set created. Negatives cannot be
   undone automatically. The undo is approved like any other set.

## What can be changed

| Type                       | Fields                                                                                                                                                                      | Account     |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| `ads_campaign`             | `campaignId`, `state`, `dailyBudget`, `portfolioId`                                                                                                                         | Advertising |
| `ads_ad_group`             | `adGroupId`, `state`, `defaultBid`                                                                                                                                          | Advertising |
| `ads_keyword`              | `keywordId`, `state`, `bid`                                                                                                                                                 | Advertising |
| `ads_target`               | `targetId`, `state`, `bid`                                                                                                                                                  | Advertising |
| `ads_product_ad`           | `adId`, `state`                                                                                                                                                             | Advertising |
| `ads_new_campaign`         | `key`, `name`, `targetingType`, `dailyBudget`, `biddingStrategy`, `startDate`, `portfolioId`                                                                                | Advertising |
| `ads_new_ad_group`         | `key`, `campaignId`, `name`, `defaultBid`                                                                                                                                   | Advertising |
| `ads_new_product_ad`       | `campaignId`, `adGroupId`, `sku` or `asin`                                                                                                                                  | Advertising |
| `ads_new_keyword`          | `campaignId`, `adGroupId`, `keywordText`, `matchType`, `bid`                                                                                                                | Advertising |
| `ads_new_target`           | `campaignId`, `adGroupId`, `asin`, `bid`                                                                                                                                    | Advertising |
| `ads_new_category_target`  | `campaignId`, `adGroupId`, `categoryId`, `bid`; optional `brandId`, `priceMin`, `priceMax`, `ratingMin`, `ratingMax`, and `categoryName`, `brandName` for the readable line | Advertising |
| `ads_new_negative_keyword` | `campaignId`, `adGroupId` (leave out for campaign level), `keywordText`, `matchType`                                                                                        | Advertising |
| `ads_new_negative_target`  | `campaignId`, `adGroupId`, `asin`                                                                                                                                           | Advertising |
| `listing_price`            | `sku`, `price`                                                                                                                                                              | Seller      |
| `listing_quantity`         | `sku`, `quantity` (merchant-fulfilled only)                                                                                                                                 | Seller      |
| `listing_text`             | `sku`, `title`, `bullets`, `description`                                                                                                                                    | Seller      |
| `listing_image`            | `sku`, `slot` (`main`, `1` to `8`, `swatch`), `url` (public https link)                                                                                                     | Seller      |

`state` is `ENABLED` or `PAUSED`; archiving is not offered because it cannot be undone. Money is in
the account currency. Ids are the Amazon ids from the report tables, as text.

The `ads_` types are Sponsored Products (API v3); Brands and Display types follow below. Listings use
the Listings Items API (2021-08-01).

A category target uses one category, optionally narrowed to one brand, a price range and a
star-rating range (0 to 5); a single bound becomes "over" or "under". Moving a campaign between
portfolios is undone by moving it back; adding a campaign to its first portfolio cannot be undone
automatically.

### Sponsored Brands and Display

| Type                      | Fields                                                       | Notes                                             |
| ------------------------- | ------------------------------------------------------------ | ------------------------------------------------- |
| `sb_campaign`             | `campaignId`, `state`, `dailyBudget`, `portfolioId`          | Brands API v4                                     |
| `sb_ad_group`, `sb_ad`    | `adGroupId` or `adId`, `state`                               | Brands API v4                                     |
| `sb_keyword`, `sb_target` | `keywordId` or `targetId`, `state`, `bid`                    | Brands API v3                                     |
| `sb_new_keyword`          | `campaignId`, `adGroupId`, `keywordText`, `matchType`, `bid` | existing campaign and ad group                    |
| `sb_new_target`           | `campaignId`, `adGroupId`, `asin`, `bid`                     | existing campaign and ad group                    |
| `sb_new_negative_keyword` | `campaignId`, `adGroupId`, `keywordText`, `matchType`        | not undoable                                      |
| `sb_new_negative_target`  | `campaignId`, `adGroupId`, `asin` or `brandId`               | not undoable                                      |
| `sd_campaign`             | `campaignId`, `state`, `dailyBudget`, `portfolioId`          | Display API v3                                    |
| `sd_ad_group`             | `adGroupId`, `state`, `defaultBid`                           |                                                   |
| `sd_product_ad`           | `adId`, `state`                                              |                                                   |
| `sd_target`               | `targetId`, `state`, `bid`                                   |                                                   |
| `sd_new_campaign`         | `key`, `name`, `dailyBudget`, `startDate`, `portfolioId`     | product targeting (tactic T00020), cost per click |
| `sd_new_ad_group`         | `key`, `campaignId`, `name`, `defaultBid`, `bidOptimization` |                                                   |
| `sd_new_product_ad`       | `campaignId`, `adGroupId`, `sku` or `asin`                   |                                                   |
| `sd_new_target`           | `campaignId`, `adGroupId`, `asin`, `bid`                     |                                                   |
| `sd_new_category_target`  | as `ads_new_category_target`                                 |                                                   |
| `sd_new_negative_target`  | `campaignId`, `adGroupId`, `asin` or `brandId`               | not undoable                                      |

New Brands campaigns are not offered: they need creative assets (logo, headline, landing page),
which the user sets up in the Amazon console. Display audience (remarketing) campaigns are not
offered either. The Brands v3 and Display APIs take ids as JSON numbers; an id too large for one
is refused rather than rounded.

Not yet: bidding rules and placement adjustments, Vendor Central, FBA stock.

## Audit trail

The engine writes one JSON file per change set to R2, at
`changes/<account id>/<day proposed, account time>/<set id>.json`. It only ever adds events:

| Event           | Holds                                                                      |
| --------------- | -------------------------------------------------------------------------- |
| `proposed`      | every item with its value before and its readable line                     |
| `applied`       | how it was approved (`setup page` or `claude`), status, each item's result |
| `discarded`     | who discarded it                                                           |
| `undo_proposed` | the id of the undo set (whose own file has `undoOf`)                       |

When a set changes something on Amazon, the engine appends one line to that day's memory log:
`Bulk change applied on Amazon. Audit: <file>`. Memory holds no other record of changes. A failed
audit write never undoes a change; the set and its results stay in `control_change_sets`.

## Looking before changing

The report tables are a day old and leave out anything without impressions. Before building or
copying ads, Claude reads the live account with these read-only tools:

| Tool                  | Returns                                                                                  |
| --------------------- | ---------------------------------------------------------------------------------------- |
| `ads_list_campaigns`  | Campaigns of one ad product (SP, SB or SD), optionally by name or portfolio              |
| `ads_get_campaign`    | One campaign's ad groups with default bids, product ads, keywords, targets and negatives |
| `ads_list_portfolios` | Portfolio ids and names                                                                  |
| `ads_find_categories` | Targetable categories suggested from up to 50 ASINs                                      |
| `ads_category_brands` | Brands inside a category, optionally by name                                             |

The `ads-ops` seller skill (`sellerinfra-skills/skills/ads-ops`) walks Claude through a build:
read the brief, look at the live account, ask about money, propose one set, and check the result.
The `sc-ops` skill (`sellerinfra-skills/skills/sc-ops`) does the same for listing prices, stock and
text, and lists the Seller Central changes that are not available yet.

Listing images: Amazon downloads the image from a public link; it does not take a file. The
seller uploads to Imgur or Dropbox and pastes the link. Before proposing, the engine turns share
links into direct image links (`src/changes/images.ts`), downloads the image once, and refuses
web pages, Google Drive links, private or local addresses, files over 10 MB, and images under
500 px. Undo puts back the image link Amazon had in that slot; a slot that was empty keeps the
new image.

## Permissions

- Ads: the Amazon Ads connection already allows campaign management.
- Listings: the Seller Central app needs the **Product Listing** role in Amazon's developer
  console. Without it, Amazon refuses and the user is told the connection does not allow listing
  changes.

## Code

- `src/changes/types.ts`: the change types and the proposal shape.
- `src/changes/index.ts`: propose, apply, undo, discard, settings.
- `src/changes/ads.ts`: Sponsored Products reads and batched writes; Amazon's per-item results.
- `src/changes/brands.ts` and `src/changes/display.ts`: the same for Sponsored Brands and Display,
  with `src/changes/wire.ts` for their shared number ids, states and per-item replies.
- `src/changes/lookup.ts`: the read-only lookups behind the `ads_` tools.
- `src/changes/audit.ts`: the audit files in `changes/` and the memory pointer.
- `src/changes/listings.ts`: reading a listing, building the patch, validating and sending it.
- `migrations/0007_changes.sql`: `control_change_sets` and `control_change_settings`.
- Tests: `test/workers/changes.test.ts`, `test/workers/ads-ops.test.ts` and
  `test/workers/brands-display.test.ts` run every path against a stand-in for Amazon.
