import { IMAGE_SLOTS } from './images';
import { z } from 'zod';
// Changes Claude may propose. Each is one typed edit, never a raw API call, so the engine can show
// it, check it against the limits, record the value before, and undo it.
// An id starting with "$" refers to the `key` of a new campaign or ad group earlier in the same set.
const id = z.string().regex(/^(\$[a-z0-9_-]{1,30}|\d{1,30})$/i, 'Use an Amazon id or a $key.');
const state = z.enum(['ENABLED', 'PAUSED']);
const money = z.number().positive().max(100000);
const key = z.string().regex(/^[a-z0-9_-]{1,30}$/i);
const amazonId = z.string().regex(/^\d{1,30}$/, 'Use an Amazon id.');
const label = z.string().min(1).max(200);
export const ChangeItem = z.discriminatedUnion('type', [
  // Sponsored Products: edits to what exists.
  z.object({
    type: z.literal('ads_campaign'),
    campaignId: id,
    state: state.optional(),
    dailyBudget: money.optional(),
    portfolioId: amazonId.optional(),
  }),
  z.object({
    type: z.literal('ads_ad_group'),
    adGroupId: id,
    state: state.optional(),
    defaultBid: money.optional(),
  }),
  z.object({
    type: z.literal('ads_keyword'),
    keywordId: id,
    state: state.optional(),
    bid: money.optional(),
  }),
  z.object({
    type: z.literal('ads_target'),
    targetId: id,
    state: state.optional(),
    bid: money.optional(),
  }),
  z.object({ type: z.literal('ads_product_ad'), adId: id, state }),
  // Sponsored Products: new things.
  z.object({
    type: z.literal('ads_new_campaign'),
    key,
    name: z.string().min(1).max(128),
    targetingType: z.enum(['AUTO', 'MANUAL']),
    dailyBudget: money,
    biddingStrategy: z
      .enum(['LEGACY_FOR_SALES', 'AUTO_FOR_SALES', 'MANUAL'])
      .default('LEGACY_FOR_SALES'),
    startDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
    state: state.default('ENABLED'),
    portfolioId: amazonId.optional(),
  }),
  z.object({
    type: z.literal('ads_new_ad_group'),
    key,
    campaignId: id,
    name: z.string().min(1).max(255),
    defaultBid: money,
    state: state.default('ENABLED'),
  }),
  z.object({
    type: z.literal('ads_new_product_ad'),
    campaignId: id,
    adGroupId: id,
    sku: z.string().max(200).optional(),
    asin: z
      .string()
      .regex(/^[A-Z0-9]{10}$/)
      .optional(),
  }),
  z.object({
    type: z.literal('ads_new_keyword'),
    campaignId: id,
    adGroupId: id,
    keywordText: z.string().min(1).max(80),
    matchType: z.enum(['EXACT', 'PHRASE', 'BROAD']),
    bid: money,
  }),
  z.object({
    type: z.literal('ads_new_target'),
    campaignId: id,
    adGroupId: id,
    asin: z.string().regex(/^[A-Z0-9]{10}$/),
    bid: money,
  }),
  // A whole category, optionally narrowed to one brand, a price range and a star-rating range.
  // The names are only for the line the user reads; Amazon gets the ids.
  z.object({
    type: z.literal('ads_new_category_target'),
    campaignId: id,
    adGroupId: id,
    categoryId: amazonId,
    categoryName: label.optional(),
    brandId: amazonId.optional(),
    brandName: label.optional(),
    priceMin: money.optional(),
    priceMax: money.optional(),
    ratingMin: z.number().min(0).max(5).optional(),
    ratingMax: z.number().min(0).max(5).optional(),
    bid: money,
  }),
  z.object({
    type: z.literal('ads_new_negative_keyword'),
    campaignId: id,
    adGroupId: id.optional(),
    keywordText: z.string().min(1).max(80),
    matchType: z.enum(['NEGATIVE_EXACT', 'NEGATIVE_PHRASE']),
  }),
  z.object({
    type: z.literal('ads_new_negative_target'),
    campaignId: id,
    adGroupId: id,
    asin: z.string().regex(/^[A-Z0-9]{10}$/),
  }),
  // Sponsored Brands: edits, and additions to campaigns that already exist. New Brands campaigns need
  // creative assets (logo, headline, landing page), so they are built in the Amazon console.
  z.object({
    type: z.literal('sb_campaign'),
    campaignId: amazonId,
    state: state.optional(),
    dailyBudget: money.optional(),
    portfolioId: amazonId.optional(),
  }),
  z.object({ type: z.literal('sb_ad_group'), adGroupId: amazonId, state }),
  z.object({ type: z.literal('sb_ad'), adId: amazonId, state }),
  z.object({
    type: z.literal('sb_keyword'),
    keywordId: amazonId,
    state: state.optional(),
    bid: money.optional(),
  }),
  z.object({
    type: z.literal('sb_target'),
    targetId: amazonId,
    state: state.optional(),
    bid: money.optional(),
  }),
  z.object({
    type: z.literal('sb_new_keyword'),
    campaignId: amazonId,
    adGroupId: amazonId,
    keywordText: z.string().min(1).max(80),
    matchType: z.enum(['EXACT', 'PHRASE', 'BROAD']),
    bid: money,
  }),
  z.object({
    type: z.literal('sb_new_target'),
    campaignId: amazonId,
    adGroupId: amazonId,
    asin: z.string().regex(/^[A-Z0-9]{10}$/),
    bid: money,
  }),
  z.object({
    type: z.literal('sb_new_negative_keyword'),
    campaignId: amazonId,
    adGroupId: amazonId,
    keywordText: z.string().min(1).max(80),
    matchType: z.enum(['NEGATIVE_EXACT', 'NEGATIVE_PHRASE']),
  }),
  z.object({
    type: z.literal('sb_new_negative_target'),
    campaignId: amazonId,
    adGroupId: amazonId,
    asin: z
      .string()
      .regex(/^[A-Z0-9]{10}$/)
      .optional(),
    brandId: amazonId.optional(),
    brandName: label.optional(),
  }),
  // Sponsored Display: edits, and new product-targeting campaigns (contextual, not audiences).
  z.object({
    type: z.literal('sd_campaign'),
    campaignId: amazonId,
    state: state.optional(),
    dailyBudget: money.optional(),
    portfolioId: amazonId.optional(),
  }),
  z.object({
    type: z.literal('sd_ad_group'),
    adGroupId: amazonId,
    state: state.optional(),
    defaultBid: money.optional(),
  }),
  z.object({ type: z.literal('sd_product_ad'), adId: amazonId, state }),
  z.object({
    type: z.literal('sd_target'),
    targetId: amazonId,
    state: state.optional(),
    bid: money.optional(),
  }),
  z.object({
    type: z.literal('sd_new_campaign'),
    key,
    name: z.string().min(1).max(128),
    dailyBudget: money,
    startDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
    portfolioId: amazonId.optional(),
    state: state.default('ENABLED'),
  }),
  z.object({
    type: z.literal('sd_new_ad_group'),
    key,
    campaignId: id,
    name: z.string().min(1).max(255),
    defaultBid: money,
    bidOptimization: z.enum(['clicks', 'conversions', 'reach']).default('clicks'),
    state: state.default('ENABLED'),
  }),
  z.object({
    type: z.literal('sd_new_product_ad'),
    campaignId: id,
    adGroupId: id,
    sku: z.string().max(200).optional(),
    asin: z
      .string()
      .regex(/^[A-Z0-9]{10}$/)
      .optional(),
  }),
  z.object({
    type: z.literal('sd_new_target'),
    campaignId: id,
    adGroupId: id,
    asin: z.string().regex(/^[A-Z0-9]{10}$/),
    bid: money,
  }),
  z.object({
    type: z.literal('sd_new_category_target'),
    campaignId: id,
    adGroupId: id,
    categoryId: amazonId,
    categoryName: label.optional(),
    brandId: amazonId.optional(),
    brandName: label.optional(),
    priceMin: money.optional(),
    priceMax: money.optional(),
    ratingMin: z.number().min(0).max(5).optional(),
    ratingMax: z.number().min(0).max(5).optional(),
    bid: money,
  }),
  z.object({
    type: z.literal('sd_new_negative_target'),
    campaignId: id,
    adGroupId: id,
    asin: z
      .string()
      .regex(/^[A-Z0-9]{10}$/)
      .optional(),
    brandId: amazonId.optional(),
    brandName: label.optional(),
  }),
  // Seller Central listings.
  z.object({ type: z.literal('listing_price'), sku: z.string().min(1).max(200), price: money }),
  z.object({
    type: z.literal('listing_quantity'),
    sku: z.string().min(1).max(200),
    quantity: z.number().int().min(0).max(1000000),
  }),
  z.object({
    type: z.literal('listing_text'),
    sku: z.string().min(1).max(200),
    title: z.string().min(1).max(500).optional(),
    bullets: z.array(z.string().min(1).max(1000)).min(1).max(10).optional(),
    description: z.string().min(1).max(4000).optional(),
  }),
  // url is a public https link to the image (Imgur, Dropbox or any host that serves the image).
  z.object({
    type: z.literal('listing_image'),
    sku: z.string().min(1).max(200),
    slot: z.enum(IMAGE_SLOTS),
    url: z.string().min(8).max(2000),
  }),
]);
export type ChangeItem = z.infer<typeof ChangeItem>;
export const Proposal = z.object({
  accountId: z.string(),
  title: z.string().min(3).max(120),
  reason: z.string().min(3).max(2000),
  items: z.array(ChangeItem).min(1).max(1000),
});
export type Proposal = z.infer<typeof Proposal>;
// What the engine stores per item: the change, the value before it, and a line a person can read.
export type Before = Record<string, unknown> | null;
export type StoredItem = { change: ChangeItem; before: Before; label: string; undoable: boolean };
export type ItemResult = {
  ok: boolean;
  id?: string;
  skipped?: boolean;
  // Left out by the user when approving the rest of the set. Never sent to Amazon.
  discarded?: boolean;
  message?: string;
};
export const ADS_TYPES = new Set(
  ChangeItem.options.map((o) => o.shape.type.value).filter((t) => /^(ads|sb|sd)_/.test(t)),
);
export const isAds = (c: ChangeItem) => /^(ads|sb|sd)_/.test(c.type);
