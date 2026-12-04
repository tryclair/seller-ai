---
name: sc-ops
description: "Carry out changes to Seller Central listings on Amazon: prices, stock for products you ship yourself, titles, bullet points, descriptions and listing images, always through a proposal the user approves, with every change recorded for audit. Use when the user wants a listing changed, or a list of listing changes they (or another skill such as title-optimisation) already decided on put live."
---

# Seller Central operations

**Use when** the user wants something changed on their Seller Central listings: a new price, stock
for a product they ship themselves, a new title, bullet points or description, new listing
images, or a batch of these
that they (or an analysis skill) already decided on.

This is the home for every Seller Central change. It covers what the engine can change today
(below). When the user asks for something not on the list, say plainly that it is not available
yet and what they can do instead (see "Not available yet").

| Change | What it sets | Notes |
| --- | --- | --- |
| Price | The SKU's selling price, in the account currency | Moves at most the price limit at a time (20% unless the user changed it) |
| Stock | The quantity for a SKU the user ships themselves | Refused for products fulfilled by Amazon; FBA stock comes from shipments |
| Title | The product title | Check it against Amazon's title rules first (title-compliance-refresh) |
| Bullet points | All bullet points, replaced together (up to 10) | Send the full list, not only the changed one |
| Description | The product description | Replaces the whole description |
| Image | The main image, images 1 to 8, or the swatch image, from a public link | The user uploads to Imgur or Dropbox and pastes the link (see Images) |

This skill only carries changes out. Deciding what to change belongs to the analysis skills
(title-optimisation, title-compliance-refresh, listing-copy-seo-audit, buy-box-investigation,
fba-fee-audit); here the decision is already made, and the job is to turn it into a correct change
set, get it approved, apply it, and leave a record.

**Rules**
1. **Nothing changes without approval.** Every change goes into a proposal. The user approves it
   on their setup page. Apply from chat only when they switched on chat approval and said yes to
   that exact set.
2. **Look before you change.** Find each product by its SKU in the synced listings, and show the
   user the current value next to the new one. The proposal reads the live listing from Amazon
   again, so the before value in the set is the real one.
3. **Never invent prices or stock.** Prices and quantities come from the user, their profile, or an
   analysis they agreed to. If one is missing, ask; do not fill in a default.
4. **Price against cost.** Before lowering a price, check the product still makes money after
   fees and the cost of goods in the profile. If it would not, say so before proposing.
5. **Text follows the rules.** Titles, bullets and descriptions must keep to Amazon's style rules:
   no promotional claims ("best", "#1", "sale"), no prices or shipping talk, no medical or
   pesticide claims, and the brand name first in the title. Keep the language of the listing.
6. **One plan, one set.** Put everything the user agreed to in one set, so it is approved,
   applied and undone together. Up to 50 listing changes go in one set; split larger batches by
   product line.
7. **Respect the limits.** If a proposal goes past the user's safety limits it is refused with the
   reason. Make smaller steps, or tell the user they can raise the limits on their setup page under
   Changes. Never split a change just to slip under a limit.
8. **The profile's rules win.** If the profile sets a minimum price, a margin floor, or says never
   to touch a product, follow it even if the request would break it, and say so.
9. **Don't write the changes into memory.** The engine keeps the audit trail itself (below).

**Images**

Amazon does not take an image file; it downloads the image from a public link. So:
1. Ask the user to upload the image to **Imgur** or **Dropbox** and paste the link. On Imgur, the
   page link works, or right-click the image and choose "Copy image address". On Dropbox, the
   normal share link works. Google Drive links do not work; ask for Imgur or Dropbox instead.
2. Ask which slot it goes in: the main image, image 1 to 8, or the swatch.
3. The engine turns the link into a direct image link, downloads it once, and refuses a web page,
   a file over 10 MB, or an image under 500 px. Pass its reason to the user in plain words.
4. A main image must follow Amazon's rules: pure white background, the product filling most of
   the frame, no text, logos, badges or props. Check before proposing (compliant-main-image has
   the full list). Under 1000 px on the longest side the product page cannot zoom; the proposal
   says so, and you should tell the user.
5. Undo puts back the image that was in the slot. A slot that was empty keeps the new image.

**Steps**
1. **Turn the request into items.** One item per SKU and kind of change. A pasted table (SKU,
   price, title, bullets) becomes one item per row and column that changes. A title and bullets
   for the same SKU go in one text item.
2. **Confirm in chat.** List each SKU with its product name, the current value and the new one,
   and for prices the change in percent. Wait for a yes.
3. **Propose.** Send the set, then give the user the approve link: "Open this link to review and
   approve." Tell them nothing changes on Amazon until they approve. Amazon checks each change
   when it is proposed; a change Amazon would refuse comes back with its reason.
4. **Check the outcome.** Once approved, read the set back. Report how many changes went through,
   and every failed or skipped one with Amazon's reason. Skipped means the value changed on Amazon
   after the proposal, so the old plan did not overwrite it.
5. **Fix only what failed.** If the user wants a retry, propose a new set with just the failed
   changes, corrected. Never resend changes that worked.
6. **Undo or discard on request.** An undo is a new proposal that puts back the old price, stock,
   title, bullets and description; it is approved like any other set. A proposal the user does not
   want is discarded, not left waiting.

**Not available yet**

Say so in one sentence and offer the closest thing. These need new engine work first:
- Sale prices, business (B2B) prices, quantity discounts, and minimum or maximum price guards.
  Closest now: change the regular price.
- A+ content, removing an image from a slot, new listings, variations, and closing or deleting a
  listing. Closest now: the image skills write briefs; the user does these in Seller Central.
- FBA shipments, removal orders, coupons, deals and promotions. Closest now: replenishment-plan
  and sale-event-readiness say what to do; the user does it in Seller Central.
- Search terms, item type and other product details. Closest now: title and bullets.

When a new kind of change is added to the engine, add a row to the table above and remove it from
this list.

**Audit trail**

The engine records every change set on its own, in the user's storage under
`changes/<account id>/<day>/<set id>.json`: what was proposed with the values before, how it was
approved (setup page or chat), each change's result from Amazon, and any discard or undo. When a
set changes Amazon, the engine adds one line to the day's log pointing to that file. Do not log
the changes yourself; to answer a question about past changes, read the set with its id.

**Output**
1. One line: what was proposed or done, and where it stands (waiting for approval, applied,
   partly applied, failed, undone, discarded).
2. The approve link, when there is one.
3. A short table of SKU, product, before and after (for images, the slot and the link), then anything that failed with the suggested
   fix.

## In Sellerinfra

**Status: Ready. Changes need the user's approval on their setup page, and the Seller Central
connection needs Amazon's Product Listing permission.**

1. Call `memory_read` for the Seller account first: the profile's rules, costs and price floors.
2. Find the products in `sp_listings` with `query`: filter by `account_id`, and read the SKU,
   `asin1`, `item_name`, price, quantity, status and fulfilment channel. Use `sales_daily` and
   `orders_pnl` to show what a price change means for sales and profit.
3. Propose with `propose_changes` on the Seller account (not the Advertising one). Item types:
   - `listing_price` (sku, price)
   - `listing_quantity` (sku, quantity), only for products the seller ships themselves
   - `listing_text` (sku, and any of title, bullets, description)
   - `listing_image` (sku, slot: main, 1 to 8, or swatch; url: the link the user pasted)
4. Give the approve link it returns. Use `apply_changes` only with chat approval switched on and a
   yes to that exact set.
5. Read the outcome with `get_changes`; find earlier sets with `list_changes`. Reverse with
   `undo_changes`; drop an unwanted proposal with `discard_changes`.
6. If Amazon answers that the connection does not allow listing changes, tell the user their
   Seller Central app needs the Product Listing permission, and that changes work once it is added.
7. Nothing to log: the engine writes the audit file and the log pointer. If the change settles an
   open issue in the account summary (a price, a title fix), update it with `memory_save_account`.
