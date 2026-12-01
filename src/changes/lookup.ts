import { z } from 'zod';
import type { Account, Env } from '../types';
import { account } from '../db/control';
import { AppError } from '../errors';
import {
  categoryRecommendations,
  categoryRefinements,
  listPortfolios,
  spSearch,
  type SpEntity,
} from './ads';
import { sbByCampaign, sbList, sbSearch, type SbEntity } from './brands';
import { sdByCampaign, sdList, sdSearch, type SdEntity } from './display';
import { toSnake, type Row } from './wire';
// Read-only lookups of the live ads account, so Claude can see what exists right now (the nightly
// reports are a day old and leave out anything without impressions) before it proposes changes.
const LIVE = { include: ['ENABLED', 'PAUSED'] };
async function adsAccount(env: Env, accountId: string): Promise<Account> {
  const a = await account(env.DB, accountId);
  if (a.kind !== 'ads')
    throw new AppError('wrong_account', 'Ad lookups need an Advertising account.', 400);
  if (a.status !== 'active')
    throw new AppError(
      'account_blocked',
      'This Amazon account needs to be reconnected first.',
      409,
    );
  return a;
}
const text = (v: unknown) => (v == null ? null : String(v));
const up = (v: unknown) => (v == null ? null : String(v).toUpperCase());
const AdProduct = z.enum(['SP', 'SB', 'SD']).default('SP');
// One shape for campaigns of all three ad products: Products has a budget object, Brands and
// Display a plain number; Display names its kind a tactic, Products a targeting type.
function campaignView(row: Row) {
  const b = row.budget;
  return {
    campaignId: text(row.campaignId),
    name: row.name,
    targetingType:
      row.targetingType ?? (row.tactic === 'T00020' ? 'PRODUCT' : (row.tactic ?? null)),
    state: up(row.state),
    dailyBudget:
      typeof b === 'object' && b ? ((b as { budget?: number }).budget ?? null) : (b ?? null),
    biddingStrategy: (row.dynamicBidding as { strategy?: string } | undefined)?.strategy ?? null,
    portfolioId: text(row.portfolioId),
    startDate: row.startDate ?? null,
    endDate: row.endDate ?? null,
  };
}
// Targets print as one readable line, for example "category 12345, brand 678, price between 100-500".
function expression(row: Row) {
  return toSnake(
    row.resolvedExpression ?? row.expression ?? row.resolvedExpressions ?? row.expressions,
  )
    .map((p) => {
      if (p.type === 'ASIN_SAME_AS') return `product ${p.value}`;
      const name = p.type
        .replace(/^ASIN_|^QUERY_/, '')
        .toLowerCase()
        .replaceAll('_', ' ')
        .replace(/ same as$/, '');
      return p.value ? `${name} ${p.value}` : name;
    })
    .join(', ');
}
export const ListCampaignsInput = z.object({
  accountId: z.string(),
  adProduct: AdProduct,
  name: z.string().min(1).max(128).optional(),
  portfolioId: z
    .string()
    .regex(/^\d{1,30}$/)
    .optional(),
  includeArchived: z.boolean().optional(),
});
export async function listCampaigns(env: Env, input: unknown) {
  const v = ListCampaignsInput.parse(input);
  const a = await adsAccount(env, v.accountId);
  let rows: Row[],
    truncated = false;
  if (v.adProduct === 'SB') rows = await sbSearch(env, a, v);
  else if (v.adProduct === 'SD') {
    rows = await sdSearch(env, a, v);
    // Display's name filter is exact, so match words here instead.
    if (v.name)
      rows = rows.filter((r) => String(r.name).toLowerCase().includes(v.name!.toLowerCase()));
  } else
    ({ rows, truncated } = await spSearch(
      env,
      a,
      'campaigns',
      {
        ...(v.includeArchived ? {} : { stateFilter: LIVE }),
        ...(v.name ? { nameFilter: { queryTermMatchType: 'BROAD_MATCH', include: [v.name] } } : {}),
        ...(v.portfolioId ? { portfolioIdFilter: { include: [v.portfolioId] } } : {}),
      },
      500,
    ));
  return {
    adProduct: v.adProduct,
    currency: a.currency_code,
    campaigns: rows.map(campaignView),
    truncated: truncated || rows.length >= 500,
  };
}
export const GetCampaignInput = z.object({
  accountId: z.string(),
  adProduct: AdProduct,
  campaignId: z.string().regex(/^\d{1,30}$/),
});
type Parts = {
  campaign?: Row;
  groups: Row[];
  ads: Row[];
  keywords: Row[];
  targets: Row[];
  negKeywords: Row[];
  negTargets: Row[];
  campNegKw: Row[];
  campNegT: Row[];
  truncated: boolean;
};
async function spParts(env: Env, a: Account, campaignId: string): Promise<Parts> {
  const byCampaign = { campaignIdFilter: { include: [campaignId] }, stateFilter: LIVE };
  const read = (entity: SpEntity) => spSearch(env, a, entity, byCampaign);
  const all = await Promise.all([
    spSearch(env, a, 'campaigns', { campaignIdFilter: { include: [campaignId] } }, 1),
    read('adGroups'),
    read('productAds'),
    read('keywords'),
    read('targets'),
    read('negativeKeywords'),
    read('negativeTargets'),
    read('campaignNegativeKeywords'),
    read('campaignNegativeTargets'),
  ]);
  const [c, groups, ads, keywords, targets, negKeywords, negTargets, campNegKw, campNegT] = all.map(
    (x) => x.rows,
  );
  return {
    campaign: c![0],
    groups: groups!,
    ads: ads!,
    keywords: keywords!,
    targets: targets!,
    negKeywords: negKeywords!,
    negTargets: negTargets!,
    campNegKw: campNegKw!,
    campNegT: campNegT!,
    truncated: all.some((x) => x.truncated),
  };
}
async function sbParts(env: Env, a: Account, campaignId: string): Promise<Parts> {
  const read = (e: SbEntity) => sbByCampaign(env, a, e, campaignId);
  const [found, groups, ads, keywords, targets, negKeywords, negTargets] = await Promise.all([
    sbList(env, a, 'campaigns', [campaignId]),
    read('adGroups'),
    read('ads'),
    read('keywords'),
    read('targets'),
    read('negativeKeywords'),
    read('negativeTargets'),
  ]);
  const lists = [groups, ads, keywords, targets, negKeywords, negTargets];
  return {
    campaign: found.get(campaignId),
    groups,
    ads,
    keywords,
    targets,
    negKeywords,
    negTargets,
    campNegKw: [],
    campNegT: [],
    truncated: lists.some((l) => l.length >= 2000),
  };
}
async function sdParts(env: Env, a: Account, campaignId: string): Promise<Parts> {
  const read = (e: SdEntity) => sdByCampaign(env, a, e, campaignId);
  const [found, groups, ads, targets, negTargets] = await Promise.all([
    sdList(env, a, 'campaigns', [campaignId]),
    read('adGroups'),
    read('productAds'),
    read('targets'),
    read('negativeTargets'),
  ]);
  const lists = [groups, ads, targets, negTargets];
  return {
    campaign: found.get(campaignId),
    groups,
    ads,
    keywords: [],
    targets,
    negKeywords: [],
    negTargets,
    campNegKw: [],
    campNegT: [],
    truncated: lists.some((l) => l.length >= 2000),
  };
}
// One campaign with everything under it, grouped by ad group, as Amazon has it now.
export async function getCampaign(env: Env, input: unknown) {
  const v = GetCampaignInput.parse(input);
  const a = await adsAccount(env, v.accountId);
  const p =
    v.adProduct === 'SB'
      ? await sbParts(env, a, v.campaignId)
      : v.adProduct === 'SD'
        ? await sdParts(env, a, v.campaignId)
        : await spParts(env, a, v.campaignId);
  if (!p.campaign) throw new AppError('not_found', 'That campaign was not found on Amazon.', 404);
  const inGroup = (rows: Row[], id: unknown) =>
    rows.filter((r) => String(r.adGroupId) === String(id));
  const keywordView = (r: Row) => ({ keywordText: r.keywordText, matchType: up(r.matchType) });
  return {
    adProduct: v.adProduct,
    currency: a.currency_code,
    campaign: campaignView(p.campaign),
    adGroups: p.groups.map((g) => ({
      adGroupId: text(g.adGroupId),
      name: g.name,
      state: up(g.state),
      defaultBid: g.defaultBid ?? null,
      // Brands ads are creatives showing several products; Products and Display ads are one each.
      productAds: inGroup(p.ads, g.adGroupId).map((r) =>
        v.adProduct === 'SB'
          ? {
              adId: text(r.adId),
              name: r.name ?? null,
              asins: (r.creative as { asins?: string[] } | undefined)?.asins ?? [],
              state: up(r.state),
            }
          : { adId: text(r.adId), asin: r.asin ?? null, sku: r.sku ?? null, state: up(r.state) },
      ),
      keywords: inGroup(p.keywords, g.adGroupId).map((r) => ({
        keywordId: text(r.keywordId),
        ...keywordView(r),
        bid: r.bid ?? null,
        state: up(r.state),
      })),
      targets: inGroup(p.targets, g.adGroupId).map((r) => ({
        targetId: text(r.targetId),
        expressionType: up(r.expressionType),
        target: expression(r),
        bid: r.bid ?? null,
        state: up(r.state),
      })),
      negativeKeywords: inGroup(p.negKeywords, g.adGroupId).map(keywordView),
      negativeTargets: inGroup(p.negTargets, g.adGroupId).map((r) => ({ target: expression(r) })),
    })),
    campaignNegativeKeywords: p.campNegKw.map(keywordView),
    campaignNegativeTargets: p.campNegT.map((r) => ({ target: expression(r) })),
    truncated: p.truncated,
  };
}
export async function portfolios(env: Env, input: unknown) {
  const v = z.object({ accountId: z.string() }).parse(input);
  const a = await adsAccount(env, v.accountId);
  return {
    portfolios: (await listPortfolios(env, a))
      .filter((p) => p.state !== 'ARCHIVED')
      .map((p) => ({
        portfolioId: text(p.portfolioId),
        name: p.name,
        state: p.state,
        budget: p.budget ?? null,
      })),
  };
}
// Names by id, for readable change lines. Empty when Amazon cannot be reached; the id still shows.
export async function portfolioNames(env: Env, a: Account) {
  try {
    return new Map(
      (await listPortfolios(env, a)).map((p) => [String(p.portfolioId), String(p.name)]),
    );
  } catch {
    return new Map<string, string>();
  }
}
export const FindCategoriesInput = z.object({
  accountId: z.string(),
  asins: z
    .array(z.string().regex(/^[A-Z0-9]{10}$/))
    .min(1)
    .max(50),
});
export async function findCategories(env: Env, input: unknown) {
  const v = FindCategoriesInput.parse(input);
  const a = await adsAccount(env, v.accountId);
  const rows = await categoryRecommendations(env, a, v.asins);
  return {
    categories: rows
      .filter((c) => c.canBeTargeted !== false)
      .map((c) => ({ categoryId: text(c.id), name: c.name, path: c.path ?? null })),
  };
}
export const CategoryBrandsInput = z.object({
  accountId: z.string(),
  categoryId: z.string().regex(/^\d{1,30}$/),
  search: z.string().min(1).max(100).optional(),
});
export async function categoryBrands(env: Env, input: unknown) {
  const v = CategoryBrandsInput.parse(input);
  const a = await adsAccount(env, v.accountId);
  const brands = (await categoryRefinements(env, a, v.categoryId)).brands ?? [];
  const q = v.search?.toLowerCase();
  const matched = q ? brands.filter((b) => String(b.name).toLowerCase().includes(q)) : brands;
  return {
    brands: matched.slice(0, 200).map((b) => ({ brandId: text(b.id), name: b.name })),
    truncated: matched.length > 200,
  };
}
