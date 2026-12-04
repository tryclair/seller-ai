import { z } from 'zod';
import type { Account, Env } from '../types';
import { all, one, run, now } from '../db/client';
import { account } from '../db/control';
import { AppError, safeError } from '../errors';
import { spList, spWrite, type SpEntity } from './ads';
import { sbList, sbWrite, type SbEntity } from './brands';
import { sdList, sdWrite, type SdEntity } from './display';
import { toSnake, type Row as WireRow } from './wire';
import { portfolioNames } from './lookup';
import { audit, type Via } from './audit';
import { getListing, patchFor, patchListing, type ListingNow } from './listings';
import { checkImage, slotName, zoomable } from './images';
import {
  ChangeItem,
  Proposal,
  isAds,
  type Before,
  type ItemResult,
  type StoredItem,
} from './types';
// Changes on Amazon: Claude proposes, the user approves, the engine applies and records each result.
type Settings = {
  chat_approval: number;
  max_items: number;
  max_bid_change_pct: number;
  max_budget_increase_pct: number;
  max_price_change_pct: number;
};
const LISTING_LIMIT = 50;
export async function changeSettings(env: Env) {
  const s = (await one<Settings>(env.DB, 'SELECT * FROM control_change_settings WHERE id=1'))!;
  return {
    chatApproval: !!s.chat_approval,
    maxItems: s.max_items,
    maxBidChangePct: s.max_bid_change_pct,
    maxBudgetIncreasePct: s.max_budget_increase_pct,
    maxPriceChangePct: s.max_price_change_pct,
  };
}
const SettingsInput = z.object({
  chatApproval: z.boolean().optional(),
  maxItems: z.number().int().min(1).max(1000).optional(),
  maxBidChangePct: z.number().int().min(1).max(500).optional(),
  maxBudgetIncreasePct: z.number().int().min(1).max(1000).optional(),
  maxPriceChangePct: z.number().int().min(1).max(100).optional(),
});
export async function saveChangeSettings(env: Env, body: unknown) {
  const v = SettingsInput.parse(body),
    cur = await changeSettings(env);
  const next = { ...cur, ...v };
  await run(
    env.DB,
    'UPDATE control_change_settings SET chat_approval=?,max_items=?,max_bid_change_pct=?,max_budget_increase_pct=?,max_price_change_pct=?,updated_at=? WHERE id=1',
    [
      next.chatApproval ? 1 : 0,
      next.maxItems,
      next.maxBidChangePct,
      next.maxBudgetIncreasePct,
      next.maxPriceChangePct,
      now(),
    ],
  );
  return next;
}
// Edits to existing ads, per ad product: which entity, which id. Sponsored Products (ads_),
// Sponsored Brands (sb_) and Sponsored Display (sd_) each have their own Amazon API.
type Program = 'sp' | 'sb' | 'sd';
type Target = { program: Program; entity: string };
const UPDATES = {
  ads_campaign: { program: 'sp', entity: 'campaigns', id: 'campaignId' },
  ads_ad_group: { program: 'sp', entity: 'adGroups', id: 'adGroupId' },
  ads_keyword: { program: 'sp', entity: 'keywords', id: 'keywordId' },
  ads_target: { program: 'sp', entity: 'targets', id: 'targetId' },
  ads_product_ad: { program: 'sp', entity: 'productAds', id: 'adId' },
  sb_campaign: { program: 'sb', entity: 'campaigns', id: 'campaignId' },
  sb_ad_group: { program: 'sb', entity: 'adGroups', id: 'adGroupId' },
  sb_ad: { program: 'sb', entity: 'ads', id: 'adId' },
  sb_keyword: { program: 'sb', entity: 'keywords', id: 'keywordId' },
  sb_target: { program: 'sb', entity: 'targets', id: 'targetId' },
  sd_campaign: { program: 'sd', entity: 'campaigns', id: 'campaignId' },
  sd_ad_group: { program: 'sd', entity: 'adGroups', id: 'adGroupId' },
  sd_product_ad: { program: 'sd', entity: 'productAds', id: 'adId' },
  sd_target: { program: 'sd', entity: 'targets', id: 'targetId' },
} as const satisfies Record<string, Target & { id: string }>;
const listFor = (env: Env, a: Account, t: Target, ids: string[]) =>
  t.program === 'sp'
    ? spList(env, a, t.entity as SpEntity, ids)
    : t.program === 'sb'
      ? sbList(env, a, t.entity as SbEntity, ids)
      : sdList(env, a, t.entity as SdEntity, ids);
// What a new thing becomes once it exists, so an undo can pause it.
const CREATED: Partial<Record<ChangeItem['type'], [UpdateType, string]>> = {
  ads_new_campaign: ['ads_campaign', 'campaignId'],
  ads_new_ad_group: ['ads_ad_group', 'adGroupId'],
  ads_new_product_ad: ['ads_product_ad', 'adId'],
  ads_new_keyword: ['ads_keyword', 'keywordId'],
  ads_new_target: ['ads_target', 'targetId'],
  ads_new_category_target: ['ads_target', 'targetId'],
  sb_new_keyword: ['sb_keyword', 'keywordId'],
  sb_new_target: ['sb_target', 'targetId'],
  sd_new_campaign: ['sd_campaign', 'campaignId'],
  sd_new_ad_group: ['sd_ad_group', 'adGroupId'],
  sd_new_product_ad: ['sd_product_ad', 'adId'],
  sd_new_target: ['sd_target', 'targetId'],
  sd_new_category_target: ['sd_target', 'targetId'],
};
type UpdateType = keyof typeof UPDATES;
const isUpdate = (c: ChangeItem): c is Extract<ChangeItem, { type: UpdateType }> =>
  c.type in UPDATES;
const isListing = (c: ChangeItem) => c.type.startsWith('listing_');
const field = (c: ChangeItem, name: string) => (c as Record<string, unknown>)[name];
const resolveId = (v: string, keys: Map<string, string>) =>
  v.startsWith('$') ? keys.get(v.slice(1)) : v;
const kindOf = (type: string) => type.replace(/^(ads|sb|sd)_/, '');
const text = (v: unknown) => (v == null ? null : String(v));
// The value before an edit, in one shape for all three ad products (states in upper case).
function adsBefore(type: UpdateType, row: WireRow): Before {
  const state = row.state == null ? null : String(row.state).toUpperCase();
  const base = { state, name: row.name ?? null };
  const kind = kindOf(type);
  if (kind === 'campaign') {
    const budget = row.budget;
    return {
      ...base,
      dailyBudget:
        typeof budget === 'object' && budget
          ? ((budget as { budget?: number }).budget ?? null)
          : (budget ?? null),
      portfolioId: text(row.portfolioId),
    };
  }
  if (kind === 'ad_group') return { ...base, defaultBid: row.defaultBid ?? null };
  if (kind === 'keyword')
    return {
      state,
      bid: row.bid ?? null,
      keywordText: row.keywordText,
      matchType: row.matchType == null ? null : String(row.matchType).toUpperCase(),
      adGroupId: text(row.adGroupId),
      campaignId: text(row.campaignId),
    };
  if (kind === 'target')
    return {
      state,
      bid: row.bid ?? null,
      expression: JSON.stringify(
        toSnake(
          row.resolvedExpression ?? row.expression ?? row.resolvedExpressions ?? row.expressions,
        ),
      ),
      adGroupId: text(row.adGroupId),
      campaignId: text(row.campaignId),
    };
  return {
    ...base,
    name: row.name ?? row.adName ?? null,
    sku: row.sku ?? null,
    asin: row.asin ?? null,
  };
}
function listingBefore(l: ListingNow): Before {
  return {
    price: l.price,
    currency: l.currency,
    quantity: l.quantity,
    fulfilledByAmazon: l.fulfilledByAmazon,
    title: l.title,
    bullets: l.bullets,
    description: l.description,
    images: l.images,
  };
}
// Current values on Amazon for every edit, read live. Creates have no value before.
async function readBefore(env: Env, a: Account, items: ChangeItem[]): Promise<Before[]> {
  const out: Before[] = items.map(() => null);
  const byEntity = new Map<string, { target: Target; list: { index: number; id: string }[] }>();
  items.forEach((c, index) => {
    if (!isUpdate(c)) return;
    const u = UPDATES[c.type],
      id = String(field(c, u.id));
    if (id.startsWith('$')) return;
    const k = `${u.program}:${u.entity}`;
    const entry = byEntity.get(k) ?? {
      target: u as Target,
      list: [] as { index: number; id: string }[],
    };
    entry.list.push({ index, id });
    byEntity.set(k, entry);
  });
  const missing: string[] = [];
  for (const { target, list } of byEntity.values()) {
    const found = await listFor(env, a, target, [...new Set(list.map((x) => x.id))]);
    for (const { index, id } of list) {
      const row = found.get(id);
      if (!row) missing.push(id);
      else out[index] = adsBefore(items[index]!.type as UpdateType, row);
    }
  }
  const listings = new Map<string, ListingNow | null>();
  for (const [index, c] of items.entries()) {
    if (!isListing(c)) continue;
    const sku = String(field(c, 'sku'));
    if (!listings.has(sku)) listings.set(sku, await getListing(env, a, sku));
    const l = listings.get(sku);
    if (!l) missing.push(sku);
    else out[index] = listingBefore(l);
  }
  if (missing.length)
    throw new AppError(
      'not_found',
      `These were not found on Amazon: ${missing.slice(0, 10).join(', ')}${missing.length > 10 ? '…' : ''}.`,
      404,
    );
  return out;
}
const num = (v: unknown) => (typeof v === 'number' ? v : v == null ? null : Number(v));
const amount = (v: unknown, cur: string) =>
  num(v) == null ? 'not set' : `${num(v)!.toFixed(2)} ${cur}`;
const pct = (from: number | null, to: number) => (from ? Math.abs((to - from) / from) * 100 : null);
const range = (min?: number, max?: number, unit = '') =>
  min !== undefined && max !== undefined
    ? `${min}–${max}${unit}`
    : min !== undefined
      ? `over ${min}${unit}`
      : `under ${max}${unit}`;
function describe(
  c: ChangeItem,
  b: Before,
  cur: string,
  portfolios: Map<string, string> = new Map(),
): string {
  const parts: string[] = [];
  const arrow = (name: string, from: unknown, to: unknown, money = true) =>
    parts.push(
      `${name} ${money ? amount(from, cur) : String(from ?? 'not set')} → ${money ? amount(to, cur) : String(to)}`,
    );
  const bb = b ?? {};
  const f = (k: string) => field(c, k) as never;
  const portfolio = (v: unknown) =>
    v == null ? 'none' : `“${portfolios.get(String(v)) ?? String(v)}”`;
  // Brands and Display lines say so; Sponsored Products lines read as before.
  const ad = c.type.startsWith('sb_') ? 'Brands ' : c.type.startsWith('sd_') ? 'Display ' : '';
  const name = (thing: string) => (ad ? ad + thing : thing[0]!.toUpperCase() + thing.slice(1));
  const edits = () => {
    if (f('state')) arrow('status', bb.state, f('state'), false);
    if (f('bid')) arrow('bid', bb.bid, f('bid'));
    if (f('defaultBid')) arrow('default bid', bb.defaultBid, f('defaultBid'));
    if (f('dailyBudget')) arrow('daily budget', bb.dailyBudget, f('dailyBudget'));
    if (f('portfolioId'))
      parts.push(`portfolio ${portfolio(bb.portfolioId)} → ${portfolio(f('portfolioId'))}`);
    return parts.join(', ');
  };
  const excluded = () =>
    f('asin')
      ? `Exclude product ${f('asin')}`
      : `Exclude brand ${f('brandName') ? `“${f('brandName')}”` : f('brandId')}`;
  switch (c.type) {
    case 'ads_campaign':
    case 'sb_campaign':
    case 'sd_campaign':
      return `${name('campaign')} “${bb.name ?? c.campaignId}”: ${edits()}`;
    case 'ads_ad_group':
    case 'sb_ad_group':
    case 'sd_ad_group':
      return `${name('ad group')} “${bb.name ?? c.adGroupId}”: ${edits()}`;
    case 'ads_keyword':
    case 'sb_keyword':
      return `${name('keyword')} “${bb.keywordText ?? c.keywordId}” (${String(bb.matchType ?? '').toLowerCase()}): ${edits()}`;
    case 'ads_target':
    case 'sb_target':
    case 'sd_target':
      return `${name('target')} ${c.targetId}: ${edits()}`;
    case 'ads_product_ad':
    case 'sd_product_ad':
      return `${name('product ad')} ${bb.sku ?? bb.asin ?? c.adId}: status ${String(bb.state)} → ${c.state}`;
    case 'sb_ad':
      return `Brands ad “${bb.name ?? c.adId}”: status ${String(bb.state)} → ${c.state}`;
    case 'ads_new_campaign':
      return `New ${c.targetingType.toLowerCase()} campaign “${c.name}”, daily budget ${amount(c.dailyBudget, cur)}${c.portfolioId ? `, in portfolio ${portfolio(c.portfolioId)}` : ''}`;
    case 'sd_new_campaign':
      return `New Display campaign “${c.name}” (product targeting), daily budget ${amount(c.dailyBudget, cur)}${c.portfolioId ? `, in portfolio ${portfolio(c.portfolioId)}` : ''}`;
    case 'ads_new_ad_group':
    case 'sd_new_ad_group':
      return `New ${ad}ad group “${c.name}”, default bid ${amount(c.defaultBid, cur)}`;
    case 'ads_new_product_ad':
    case 'sd_new_product_ad':
      return `${ad ? 'Display: advertise' : 'Advertise'} ${c.sku ?? c.asin}`;
    case 'ads_new_keyword':
    case 'sb_new_keyword':
      return `New ${ad}keyword “${c.keywordText}” (${c.matchType.toLowerCase()}), bid ${amount(c.bid, cur)}`;
    case 'ads_new_target':
    case 'sb_new_target':
    case 'sd_new_target':
      return `${ad ? ad + 'target' : 'Target'} product ${c.asin}, bid ${amount(c.bid, cur)}`;
    case 'ads_new_category_target':
    case 'sd_new_category_target': {
      const narrow = [
        c.brandId && `brand ${c.brandName ? `“${c.brandName}”` : c.brandId}`,
        (c.priceMin !== undefined || c.priceMax !== undefined) &&
          `price ${range(c.priceMin, c.priceMax, ' ' + cur)}`,
        (c.ratingMin !== undefined || c.ratingMax !== undefined) &&
          `rating ${range(c.ratingMin, c.ratingMax, '★')}`,
      ].filter(Boolean);
      return `${ad ? ad + 'target' : 'Target'} category ${c.categoryName ? `“${c.categoryName}”` : c.categoryId}${narrow.length ? ` (${narrow.join(', ')})` : ''}, bid ${amount(c.bid, cur)}`;
    }
    case 'ads_new_negative_keyword':
    case 'sb_new_negative_keyword':
      return `${ad ? ad + 'negative' : 'Negative'} ${c.matchType === 'NEGATIVE_EXACT' ? 'exact' : 'phrase'} “${c.keywordText}”${f('adGroupId') ? '' : ' on the whole campaign'}`;
    case 'ads_new_negative_target':
    case 'sb_new_negative_target':
    case 'sd_new_negative_target':
      return (ad ? ad.trim() + ': ' : '') + excluded();
    case 'listing_price':
      return `Listing ${c.sku}: price ${amount(bb.price, String(bb.currency ?? cur))} → ${amount(c.price, String(bb.currency ?? cur))}`;
    case 'listing_quantity':
      return `Listing ${c.sku}: stock ${String(bb.quantity ?? 'not set')} → ${c.quantity}`;
    case 'listing_text':
      return `Listing ${c.sku}: new ${[c.title && 'title', c.bullets && 'bullets', c.description && 'description'].filter(Boolean).join(', ')}`;
    case 'listing_image': {
      const had = (bb.images as Record<string, string> | undefined)?.[c.slot];
      return `Listing ${c.sku}: ${had ? 'replace' : 'add'} ${slotName(c.slot)} → ${c.url}`;
    }
  }
}
// The safety limits from the setup page. An undo skips them: it puts back what was there.
function overLimit(
  c: ChangeItem,
  b: Before,
  s: Awaited<ReturnType<typeof changeSettings>>,
): string | null {
  const bb = b ?? {};
  const kind = isUpdate(c) ? kindOf(c.type) : '';
  const bid =
    kind === 'keyword' || kind === 'target'
      ? (field(c, 'bid') as number | undefined)
      : kind === 'ad_group'
        ? (field(c, 'defaultBid') as number | undefined)
        : undefined;
  if (bid !== undefined) {
    const from = num(kind === 'ad_group' ? bb.defaultBid : bb.bid),
      p = pct(from, bid);
    if (p !== null && p > s.maxBidChangePct)
      return `bid changes by ${Math.round(p)}% (limit ${s.maxBidChangePct}%)`;
  }
  const budget = kind === 'campaign' ? (field(c, 'dailyBudget') as number | undefined) : undefined;
  if (budget) {
    const from = num(bb.dailyBudget);
    if (from && budget > from && ((budget - from) / from) * 100 > s.maxBudgetIncreasePct)
      return `budget rises by ${Math.round(((budget - from) / from) * 100)}% (limit ${s.maxBudgetIncreasePct}%)`;
  }
  if (c.type === 'listing_price') {
    const p = pct(num(bb.price), c.price);
    if (p !== null && p > s.maxPriceChangePct)
      return `price changes by ${Math.round(p)}% (limit ${s.maxPriceChangePct}%)`;
  }
  return null;
}
function checkShape(a: Account, items: ChangeItem[]) {
  if (items.some(isAds) && a.kind !== 'ads')
    throw new AppError('wrong_account', 'Ad changes need an Advertising account.', 400);
  if (items.some(isListing) && a.kind !== 'seller')
    throw new AppError('wrong_account', 'Listing changes need a Seller Central account.', 400);
  if (items.filter(isListing).length > LISTING_LIMIT)
    throw new AppError('too_many', `Keep listing changes to ${LISTING_LIMIT} per set.`, 400);
  const campaigns = new Set<string>(),
    groups = new Set<string>();
  const ref = (v: unknown, known: Set<string>, what: string) => {
    if (typeof v === 'string' && v.startsWith('$') && !known.has(v.slice(1)))
      throw new AppError(
        'bad_reference',
        `${v} must name a new ${what} listed earlier in the same set.`,
        400,
      );
  };
  for (const c of items) {
    ref(field(c, 'campaignId'), campaigns, 'campaign');
    ref(field(c, 'adGroupId'), groups, 'ad group');
    if (
      c.type === 'ads_new_campaign' ||
      c.type === 'ads_new_ad_group' ||
      c.type === 'sd_new_campaign' ||
      c.type === 'sd_new_ad_group'
    ) {
      const set = c.type.endsWith('_campaign') ? campaigns : groups;
      if (campaigns.has(c.key) || groups.has(c.key))
        throw new AppError('bad_reference', `The key ${c.key} is used twice.`, 400);
      set.add(c.key);
    }
    if (
      (c.type === 'sb_new_negative_target' || c.type === 'sd_new_negative_target') &&
      !c.asin === !c.brandId
    )
      throw new AppError(
        'invalid_input',
        'A negative target needs an ASIN or a brand, not both.',
        400,
      );
    if ((c.type === 'ads_new_product_ad' || c.type === 'sd_new_product_ad') && !c.sku === !c.asin)
      throw new AppError(
        'invalid_input',
        'A new product ad needs a SKU or an ASIN, not both.',
        400,
      );
    if (c.type === 'ads_new_category_target' || c.type === 'sd_new_category_target') {
      if (c.priceMin !== undefined && c.priceMax !== undefined && c.priceMin >= c.priceMax)
        throw new AppError('invalid_input', 'priceMin must be below priceMax.', 400);
      if (c.ratingMin !== undefined && c.ratingMax !== undefined && c.ratingMin >= c.ratingMax)
        throw new AppError('invalid_input', 'ratingMin must be below ratingMax.', 400);
    }
    if (isUpdate(c) && Object.keys(c).length <= 2)
      throw new AppError('invalid_input', 'Each edit must change something.', 400);
  }
}
const undoable = (c: ChangeItem) => !c.type.includes('_new_negative');
export async function proposeChanges(
  env: Env,
  input: unknown,
  opts: { undoOf?: string; via?: Via } = {},
) {
  const p = Proposal.parse(input);
  const a = await account(env.DB, p.accountId);
  if (a.status !== 'active')
    throw new AppError(
      'account_blocked',
      'This Amazon account needs to be reconnected first.',
      409,
    );
  const s = await changeSettings(env);
  if (p.items.length > s.maxItems)
    throw new AppError(
      'too_many',
      `This set has ${p.items.length} changes; the limit is ${s.maxItems}. Split it, or raise the limit on the setup page under Changes.`,
      400,
    );
  checkShape(a, p.items);
  // Image links: turned into direct links and downloaded once, so a bad link fails here.
  const imageNotes = new Map<number, string>();
  for (const [i, c] of p.items.entries())
    if (c.type === 'listing_image') {
      let info;
      try {
        info = await checkImage(c.url);
      } catch (error) {
        if (error instanceof AppError)
          throw new AppError(error.code, `${c.sku} ${slotName(c.slot)}: ${error.message}`, 400);
        throw error;
      }
      p.items[i] = { ...c, url: info.url };
      imageNotes.set(
        i,
        `${info.width}×${info.height} px${zoomable(info) ? '' : ', too small for zoom'}`,
      );
    }
  const before = await readBefore(env, a, p.items);
  if (!opts.undoOf) {
    const over = p.items
      .map((c, i) => ({ i, why: overLimit(c, before[i]!, s) }))
      .filter((x): x is { i: number; why: string } => !!x.why);
    if (over.length)
      throw new AppError(
        'over_limit',
        `${over.length} change${over.length === 1 ? '' : 's'} go past the safety limits, for example: ${over
          .slice(0, 3)
          .map((o) => `${describe(p.items[o.i]!, before[o.i]!, a.currency_code)} (${o.why})`)
          .join(
            '; ',
          )}. Make smaller changes, or the user can raise the limits on the setup page under Changes.`,
        400,
      );
  }
  for (const [i, c] of p.items.entries()) {
    if (c.type === 'listing_quantity' && before[i]?.fulfilledByAmazon)
      throw new AppError(
        'fba_stock',
        `${c.sku} is fulfilled by Amazon, so its stock cannot be set here.`,
        400,
      );
    if (isListing(c)) {
      const l = (await getListing(env, a, String(field(c, 'sku'))))!;
      const check = await patchListing(
        env,
        a,
        String(field(c, 'sku')),
        patchFor(a, c as never, l),
        true,
      );
      if (!check.ok)
        throw new AppError(
          'listing_invalid',
          `Amazon would reject the change to ${String(field(c, 'sku'))}: ${check.message}`,
          400,
        );
    }
  }
  const names = p.items.some((c) => field(c, 'portfolioId'))
    ? await portfolioNames(env, a)
    : undefined;
  const items: StoredItem[] = p.items.map((change, i) => ({
    change,
    before: before[i]!,
    label:
      describe(change, before[i]!, a.currency_code, names) +
      (imageNotes.has(i) ? ` (${imageNotes.get(i)})` : ''),
    undoable: undoable(change),
  }));
  const id = 'chg_' + crypto.randomUUID().replaceAll('-', '').slice(0, 20);
  await run(
    env.DB,
    "INSERT INTO control_change_sets(id,account_id,title,reason,status,items,undo_of) VALUES(?,?,?,?,'proposed',?,?)",
    [id, a.id, p.title, p.reason, JSON.stringify(items), opts.undoOf ?? null],
  );
  const set = await getChangeSet(env, id);
  await audit(
    env,
    a,
    { ...set, undoOf: opts.undoOf },
    { event: 'proposed', via: opts.via ?? 'claude', items },
  );
  return set;
}
type Row = {
  id: string;
  account_id: string;
  title: string;
  reason: string;
  status: string;
  items: string;
  results: string | null;
  undo_of: string | null;
  created_at: string;
  decided_at: string | null;
  applied_at: string | null;
  account_name?: string | null;
};
function view(r: Row) {
  const items = JSON.parse(r.items) as StoredItem[],
    results = r.results ? (JSON.parse(r.results) as ItemResult[]) : null;
  return {
    id: r.id,
    accountId: r.account_id,
    accountName: r.account_name ?? null,
    title: r.title,
    reason: r.reason,
    status: r.status,
    undoOf: r.undo_of,
    createdAt: r.created_at,
    decidedAt: r.decided_at,
    appliedAt: r.applied_at,
    counts: {
      total: items.length,
      done: results?.filter((x) => x.ok).length ?? 0,
      failed: results?.filter((x) => !x.ok && !x.skipped && !x.discarded).length ?? 0,
      skipped: results?.filter((x) => x.skipped).length ?? 0,
      discarded: results?.filter((x) => x.discarded).length ?? 0,
    },
    items: items.map((it, i) => ({
      label: it.label,
      undoable: it.undoable,
      result: results?.[i] ?? null,
    })),
  };
}
const SELECT =
  'SELECT s.*, coalesce(a.name,a.business_key) AS account_name FROM control_change_sets s JOIN control_accounts a ON a.id=s.account_id';
export async function getChangeSet(env: Env, id: string) {
  const r = await one<Row>(env.DB, SELECT + ' WHERE s.id=?', [id]);
  if (!r) throw new AppError('not_found', 'That change set does not exist.', 404);
  return view(r);
}
export async function listChangeSets(env: Env, opts: { accountId?: string; status?: string } = {}) {
  const rows = await all<Row>(
    env.DB,
    SELECT +
      ' WHERE (? IS NULL OR s.account_id=?) AND (? IS NULL OR s.status=?) ORDER BY s.created_at DESC LIMIT 50',
    [opts.accountId ?? null, opts.accountId ?? null, opts.status ?? null, opts.status ?? null],
  );
  return rows
    .map(view)
    .map(({ items, ...rest }) => ({ ...rest, preview: items.slice(0, 3).map((i) => i.label) }));
}
export async function discardChangeSet(env: Env, id: string, via: Via = 'claude') {
  const changed = await run(
    env.DB,
    "UPDATE control_change_sets SET status='discarded',decided_at=? WHERE id=? AND status='proposed'",
    [now(), id],
  );
  if (!changed)
    throw new AppError('not_proposed', 'Only a proposed change set can be discarded.', 409);
  const set = await getChangeSet(env, id);
  await audit(env, await account(env.DB, set.accountId), set, { event: 'discarded', via });
  return set;
}
// The fields an edit touches, read from a value-before, so a later change on Amazon can be spotted.
function touched(c: ChangeItem, b: Before) {
  if (c.type === 'listing_image')
    return JSON.stringify((b?.images as Record<string, string> | undefined)?.[c.slot] ?? null);
  const keys = Object.keys(c).filter(
    (k) => !['type', 'sku'].includes(k) && (!k.endsWith('Id') || k === 'portfolioId'),
  );
  const map: Record<string, string> = {
    price: 'price',
    quantity: 'quantity',
    title: 'title',
    bullets: 'bullets',
    description: 'description',
  };
  return JSON.stringify(keys.map((k) => (b ?? {})[map[k] ?? k] ?? null));
}
// Amazon's category target: one category, then optional brand, price and rating refinements.
// Ranges are "min-max"; a single bound uses the greater-than or less-than form.
export function categoryExpression(
  x: Extract<ChangeItem, { type: 'ads_new_category_target' | 'sd_new_category_target' }>,
) {
  const out: { type: string; value: string }[] = [
    { type: 'ASIN_CATEGORY_SAME_AS', value: x.categoryId },
  ];
  if (x.brandId) out.push({ type: 'ASIN_BRAND_SAME_AS', value: x.brandId });
  const range = (name: string, min?: number, max?: number) => {
    if (min !== undefined && max !== undefined)
      out.push({ type: `ASIN_${name}_BETWEEN`, value: `${min}-${max}` });
    else if (min !== undefined) out.push({ type: `ASIN_${name}_GREATER_THAN`, value: `${min}` });
    else if (max !== undefined) out.push({ type: `ASIN_${name}_LESS_THAN`, value: `${max}` });
  };
  range('PRICE', x.priceMin, x.priceMax);
  range('REVIEW_RATING', x.ratingMin, x.ratingMax);
  return out;
}
async function execute(
  env: Env,
  a: Account,
  stored: StoredItem[],
  leftOut: ReadonlySet<number> = new Set(),
): Promise<ItemResult[]> {
  const items = stored.map((s) => s.change);
  const results: (ItemResult | null)[] = items.map((_, i) =>
    leftOut.has(i)
      ? { ok: false, discarded: true, message: 'Discarded when the rest was approved.' }
      : null,
  );
  // Anything changed on Amazon since the proposal is skipped, so an old plan never overwrites new work.
  const editIdx = items
    .map((c, i) => ((isUpdate(c) || isListing(c)) && !results[i] ? i : -1))
    .filter((i) => i >= 0);
  if (editIdx.length) {
    let fresh: Before[] = [];
    try {
      fresh = await readBefore(
        env,
        a,
        editIdx.map((i) => items[i]!),
      );
    } catch (error) {
      for (const i of editIdx) results[i] = { ok: false, message: safeError(error).message };
    }
    editIdx.forEach((i, n) => {
      if (fresh[n] && touched(items[i]!, fresh[n]!) !== touched(items[i]!, stored[i]!.before))
        results[i] = {
          ok: false,
          skipped: true,
          message: 'Changed on Amazon since this was proposed.',
        };
    });
  }
  const keys = new Map<string, string>();
  // Sends every item `pick` selects, in batches per ad product and entity ("sp:keywords").
  // Sponsored Products rows are already in Amazon's shape; Brands and Display rows are in the
  // engine's shape and their adapters translate them.
  const group = async (
    pick: (c: ChangeItem) => boolean,
    where: string | ((c: ChangeItem) => string),
    method: 'POST' | 'PUT',
    row: (
      c: ChangeItem,
      id: (v: unknown) => string | undefined,
      index: number,
    ) => Record<string, unknown> | null,
    after?: (c: ChangeItem, r: ItemResult) => void,
  ) => {
    const batches = new Map<string, { index: number; row: Record<string, unknown> }[]>();
    items.forEach((c, index) => {
      if (!pick(c) || results[index]) return;
      let unresolved = false;
      const body = row(
        c,
        (v) => {
          const r = typeof v === 'string' ? resolveId(v, keys) : undefined;
          if (!r) unresolved = true;
          return r;
        },
        index,
      );
      if (unresolved || !body) {
        results[index] = {
          ok: false,
          skipped: true,
          message: 'Skipped because the new campaign or ad group it belongs to was not created.',
        };
        return;
      }
      const e = typeof where === 'function' ? where(c) : where;
      batches.set(e, [...(batches.get(e) ?? []), { index, row: body }]);
    });
    for (const [e, list] of batches) {
      const [program, entity] = e.split(':') as [Program, string];
      const rows = list.map((x) => x.row);
      let out: ItemResult[];
      try {
        out =
          program === 'sp'
            ? await spWrite(env, a, entity as SpEntity, method, rows)
            : program === 'sb'
              ? await sbWrite(env, a, entity as SbEntity, method, rows)
              : await sdWrite(env, a, entity as SdEntity, method, rows);
      } catch (error) {
        out = list.map(() => ({ ok: false, message: safeError(error).message }));
      }
      list.forEach((x, n) => {
        results[x.index] = out[n]!;
        after?.(items[x.index]!, out[n]!);
      });
    }
  };
  const t = (type: ChangeItem['type']) => (c: ChangeItem) => c.type === type;
  const enabled = { state: 'ENABLED' };
  await group(
    t('ads_new_campaign'),
    'sp:campaigns',
    'POST',
    (c) => {
      const x = c as Extract<ChangeItem, { type: 'ads_new_campaign' }>;
      return {
        name: x.name,
        targetingType: x.targetingType,
        state: x.state,
        dynamicBidding: { strategy: x.biddingStrategy },
        budget: { budgetType: 'DAILY', budget: x.dailyBudget },
        startDate: x.startDate ?? new Date().toISOString().slice(0, 10),
        ...(x.portfolioId ? { portfolioId: x.portfolioId } : {}),
      };
    },
    (c, r) => r.id && keys.set((c as { key: string }).key, r.id),
  );
  await group(
    t('ads_new_ad_group'),
    'sp:adGroups',
    'POST',
    (c, id) => {
      const x = c as Extract<ChangeItem, { type: 'ads_new_ad_group' }>;
      return {
        campaignId: id(x.campaignId),
        name: x.name,
        defaultBid: x.defaultBid,
        state: x.state,
      };
    },
    (c, r) => r.id && keys.set((c as { key: string }).key, r.id),
  );
  const place = (c: ChangeItem, id: (v: unknown) => string | undefined) => ({
    campaignId: id(field(c, 'campaignId')),
    adGroupId: id(field(c, 'adGroupId')),
  });
  await group(t('ads_new_product_ad'), 'sp:productAds', 'POST', (c, id) => {
    const x = c as Extract<ChangeItem, { type: 'ads_new_product_ad' }>;
    return { ...place(c, id), ...enabled, ...(x.sku ? { sku: x.sku } : { asin: x.asin }) };
  });
  await group(t('ads_new_keyword'), 'sp:keywords', 'POST', (c, id) => {
    const x = c as Extract<ChangeItem, { type: 'ads_new_keyword' }>;
    return {
      ...place(c, id),
      ...enabled,
      keywordText: x.keywordText,
      matchType: x.matchType,
      bid: x.bid,
    };
  });
  await group(t('ads_new_target'), 'sp:targets', 'POST', (c, id) => {
    const x = c as Extract<ChangeItem, { type: 'ads_new_target' }>;
    return {
      ...place(c, id),
      ...enabled,
      expressionType: 'MANUAL',
      expression: [{ type: 'ASIN_SAME_AS', value: x.asin }],
      bid: x.bid,
    };
  });
  await group(t('ads_new_category_target'), 'sp:targets', 'POST', (c, id) => {
    const x = c as Extract<ChangeItem, { type: 'ads_new_category_target' }>;
    return {
      ...place(c, id),
      ...enabled,
      expressionType: 'MANUAL',
      expression: categoryExpression(x),
      bid: x.bid,
    };
  });
  await group(
    t('ads_new_negative_keyword'),
    (c) => (field(c, 'adGroupId') ? 'sp:negativeKeywords' : 'sp:campaignNegativeKeywords'),
    'POST',
    (c, id) => {
      const x = c as Extract<ChangeItem, { type: 'ads_new_negative_keyword' }>;
      return {
        campaignId: id(x.campaignId),
        ...(x.adGroupId ? { adGroupId: id(x.adGroupId) } : {}),
        ...enabled,
        keywordText: x.keywordText,
        matchType: x.matchType,
      };
    },
  );
  await group(t('ads_new_negative_target'), 'sp:negativeTargets', 'POST', (c, id) => {
    const x = c as Extract<ChangeItem, { type: 'ads_new_negative_target' }>;
    return { ...place(c, id), ...enabled, expression: [{ type: 'ASIN_SAME_AS', value: x.asin }] };
  });
  // Display creates: campaign, then ad groups, then product ads and targets.
  const today = new Date().toISOString().slice(0, 10);
  await group(
    t('sd_new_campaign'),
    'sd:campaigns',
    'POST',
    (c) => {
      const x = c as Extract<ChangeItem, { type: 'sd_new_campaign' }>;
      return {
        name: x.name,
        state: x.state,
        dailyBudget: x.dailyBudget,
        startDate: x.startDate ?? today,
        ...(x.portfolioId ? { portfolioId: x.portfolioId } : {}),
      };
    },
    (c, r) => r.id && keys.set((c as { key: string }).key, r.id),
  );
  await group(
    t('sd_new_ad_group'),
    'sd:adGroups',
    'POST',
    (c, id) => {
      const x = c as Extract<ChangeItem, { type: 'sd_new_ad_group' }>;
      return {
        campaignId: id(x.campaignId),
        name: x.name,
        defaultBid: x.defaultBid,
        bidOptimization: x.bidOptimization,
        state: x.state,
      };
    },
    (c, r) => r.id && keys.set((c as { key: string }).key, r.id),
  );
  await group(t('sd_new_product_ad'), 'sd:productAds', 'POST', (c, id) => {
    const x = c as Extract<ChangeItem, { type: 'sd_new_product_ad' }>;
    return { ...place(c, id), ...enabled, ...(x.sku ? { sku: x.sku } : { asin: x.asin }) };
  });
  await group(
    (c) => c.type === 'sd_new_target' || c.type === 'sd_new_category_target',
    'sd:targets',
    'POST',
    (c, id) => {
      const x = c as Extract<ChangeItem, { type: 'sd_new_target' | 'sd_new_category_target' }>;
      return {
        ...place(c, id),
        ...enabled,
        bid: x.bid,
        expression:
          x.type === 'sd_new_target'
            ? [{ type: 'ASIN_SAME_AS', value: x.asin }]
            : categoryExpression(x),
      };
    },
  );
  const excluded = (x: { asin?: string; brandId?: string }) => [
    x.asin
      ? { type: 'ASIN_SAME_AS', value: x.asin }
      : { type: 'ASIN_BRAND_SAME_AS', value: x.brandId! },
  ];
  await group(t('sd_new_negative_target'), 'sd:negativeTargets', 'POST', (c, id) => ({
    ...place(c, id),
    ...enabled,
    expression: excluded(c as { asin?: string; brandId?: string }),
  }));
  // Brands additions to campaigns that already exist.
  await group(t('sb_new_keyword'), 'sb:keywords', 'POST', (c, id) => {
    const x = c as Extract<ChangeItem, { type: 'sb_new_keyword' }>;
    return { ...place(c, id), keywordText: x.keywordText, matchType: x.matchType, bid: x.bid };
  });
  await group(t('sb_new_target'), 'sb:targets', 'POST', (c, id) => {
    const x = c as Extract<ChangeItem, { type: 'sb_new_target' }>;
    return { ...place(c, id), bid: x.bid, expression: [{ type: 'ASIN_SAME_AS', value: x.asin }] };
  });
  await group(t('sb_new_negative_keyword'), 'sb:negativeKeywords', 'POST', (c, id) => {
    const x = c as Extract<ChangeItem, { type: 'sb_new_negative_keyword' }>;
    return { ...place(c, id), keywordText: x.keywordText, matchType: x.matchType };
  });
  await group(t('sb_new_negative_target'), 'sb:negativeTargets', 'POST', (c, id) => ({
    ...place(c, id),
    expression: excluded(c as { asin?: string; brandId?: string }),
  }));
  // Edits last. Brands keywords and targets also need their ad group and campaign, read before.
  await group(
    isUpdate,
    (c) => {
      const u = UPDATES[c.type as UpdateType];
      return `${u.program}:${u.entity}`;
    },
    'PUT',
    (c, id, i) => {
      const u = UPDATES[c.type as UpdateType];
      const body: Record<string, unknown> = { [u.id]: id(field(c, u.id)) };
      for (const k of ['state', 'bid', 'defaultBid', 'portfolioId'])
        if (field(c, k) !== undefined) body[k] = field(c, k);
      if (field(c, 'dailyBudget') !== undefined) {
        if (u.program === 'sp')
          body.budget = { budgetType: 'DAILY', budget: field(c, 'dailyBudget') };
        else body.dailyBudget = field(c, 'dailyBudget');
      }
      if (u.program === 'sb' && (u.entity === 'keywords' || u.entity === 'targets')) {
        const b = stored[i]!.before ?? {};
        body.adGroupId = b.adGroupId;
        body.campaignId = b.campaignId;
      }
      return body;
    },
  );
  for (const [i, c] of items.entries()) {
    if (!isListing(c) || results[i]) continue;
    try {
      const l = await getListing(env, a, String(field(c, 'sku')));
      if (!l) results[i] = { ok: false, message: 'This listing no longer exists.' };
      else {
        const r = await patchListing(
          env,
          a,
          String(field(c, 'sku')),
          patchFor(a, c as never, l),
          false,
        );
        results[i] = {
          ok: r.ok,
          ...(r.submissionId ? { id: r.submissionId } : {}),
          ...(r.message ? { message: r.message } : {}),
        };
      }
    } catch (error) {
      results[i] = { ok: false, message: safeError(error).message };
    }
  }
  return results.map((r) => r ?? { ok: false, message: 'Not sent.' });
}
// Which items to send: all of them, or only the 0-based positions the user kept.
async function keptItems(env: Env, id: string, only?: unknown) {
  if (only === undefined) return undefined;
  const r = await one<Row>(env.DB, 'SELECT items FROM control_change_sets WHERE id=?', [id]);
  if (!r) throw new AppError('not_found', 'That change set does not exist.', 404);
  const total = (JSON.parse(r.items) as StoredItem[]).length;
  const kept = z
    .array(
      z
        .number()
        .int()
        .min(0)
        .max(total - 1),
    )
    .min(1)
    .max(total)
    .safeParse(only);
  if (!kept.success || new Set(kept.data).size !== kept.data.length)
    throw new AppError(
      'invalid_input',
      'Pick at least one change from this set, each once. To drop them all, discard the set.',
      400,
    );
  return new Set(kept.data);
}
export async function applyChangeSet(env: Env, id: string, via: Via = 'claude', only?: unknown) {
  const kept = await keptItems(env, id, only);
  const claimed = await run(
    env.DB,
    "UPDATE control_change_sets SET status='applying',decided_at=? WHERE id=? AND status='proposed'",
    [now(), id],
  );
  if (!claimed) {
    const r = await getChangeSet(env, id);
    throw new AppError(
      'not_proposed',
      `This change set is ${r.status.replace('_', ' ')}, so it cannot be applied.`,
      409,
    );
  }
  const r = (await one<Row>(env.DB, 'SELECT * FROM control_change_sets WHERE id=?', [id]))!;
  let results: ItemResult[];
  const a = await account(env.DB, r.account_id);
  try {
    const stored = JSON.parse(r.items) as StoredItem[];
    const leftOut = new Set(kept ? stored.map((_, i) => i).filter((i) => !kept.has(i)) : []);
    results = await execute(env, a, stored, leftOut);
  } catch (error) {
    results = (JSON.parse(r.items) as StoredItem[]).map((_, i) =>
      kept && !kept.has(i)
        ? { ok: false, discarded: true, message: 'Discarded when the rest was approved.' }
        : { ok: false, message: safeError(error).message },
    );
  }
  // Items the user discarded do not count against the set: the rest decide its status.
  const sent = results.filter((x) => !x.discarded);
  const done = sent.filter((x) => x.ok).length;
  const status = done === sent.length ? 'applied' : done === 0 ? 'failed' : 'partly_applied';
  await run(env.DB, 'UPDATE control_change_sets SET status=?,results=?,applied_at=? WHERE id=?', [
    status,
    JSON.stringify(results),
    now(),
    id,
  ]);
  const set = await getChangeSet(env, id);
  await audit(env, a, set, { event: 'applied', via, status, results });
  return set;
}
// A new proposed set that puts back what an applied set changed. New things are paused.
export async function proposeUndo(env: Env, id: string, via: Via = 'claude') {
  const r = await one<Row>(env.DB, 'SELECT * FROM control_change_sets WHERE id=?', [id]);
  if (!r) throw new AppError('not_found', 'That change set does not exist.', 404);
  if (r.status !== 'applied' && r.status !== 'partly_applied')
    throw new AppError('not_applied', 'Only applied changes can be undone.', 409);
  const stored = JSON.parse(r.items) as StoredItem[],
    results = JSON.parse(r.results ?? '[]') as ItemResult[];
  const back: ChangeItem[] = [];
  const state = (v: unknown) => (v === 'ENABLED' || v === 'PAUSED' ? v : undefined);
  stored.forEach(({ change: c, before: b }, i) => {
    const res = results[i];
    if (!res?.ok) return;
    const bb = b ?? {};
    const pick = (keys: string[]) =>
      Object.fromEntries(
        keys
          .filter((k) => field(c, k) !== undefined)
          .map((k) => [k, k === 'state' ? state(bb.state) : (bb[k] ?? undefined)])
          .filter(([, v]) => v !== undefined && v !== null),
      );
    if (isUpdate(c)) {
      const u = UPDATES[c.type];
      const restore = pick(['state', 'bid', 'defaultBid', 'dailyBudget', 'portfolioId']);
      if (Object.keys(restore).length)
        back.push({ type: c.type, [u.id]: field(c, u.id), ...restore } as ChangeItem);
    } else if (res.id && CREATED[c.type]) {
      const [type, idKey] = CREATED[c.type]!;
      back.push({ type, [idKey]: res.id, state: 'PAUSED' } as ChangeItem);
    } else if (c.type === 'listing_price' && num(bb.price))
      back.push({ type: 'listing_price', sku: c.sku, price: num(bb.price)! });
    else if (c.type === 'listing_quantity' && num(bb.quantity) !== null)
      back.push({ type: 'listing_quantity', sku: c.sku, quantity: num(bb.quantity)! });
    else if (c.type === 'listing_text') {
      const t: Record<string, unknown> = {};
      if (c.title && bb.title) t.title = bb.title;
      if (c.bullets && (bb.bullets as string[] | undefined)?.length) t.bullets = bb.bullets;
      if (c.description && bb.description) t.description = bb.description;
      if (Object.keys(t).length)
        back.push({ type: 'listing_text', sku: c.sku, ...t } as ChangeItem);
    } else if (c.type === 'listing_image') {
      // Puts back the image that was there. A slot that was empty is left with the new image.
      const old = (bb.images as Record<string, string> | undefined)?.[c.slot];
      if (old) back.push({ type: 'listing_image', sku: c.sku, slot: c.slot, url: old });
    }
  });
  if (!back.length)
    throw new AppError(
      'nothing_to_undo',
      'Nothing in this change set can be undone automatically.',
      409,
    );
  const undo = await proposeChanges(
    env,
    {
      accountId: r.account_id,
      title: `Undo: ${r.title}`.slice(0, 120),
      reason: `Puts back what “${r.title}” changed.`,
      items: back,
    },
    { undoOf: id, via },
  );
  await audit(
    env,
    await account(env.DB, r.account_id),
    { id, createdAt: r.created_at, title: r.title, reason: r.reason },
    { event: 'undo_proposed', via, undoSetId: undo.id },
  );
  return undo;
}
export { ChangeItem };
