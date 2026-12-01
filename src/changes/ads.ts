import type { Account, Env } from '../types';
import { adsHost } from '../amazon/marketplaces';
import { changeRequest } from './http';
import type { ItemResult } from './types';
// Sponsored Products v3 entities used by changes.
export const SP = {
  campaigns: {
    path: '/sp/campaigns',
    media: 'spCampaign',
    key: 'campaigns',
    id: 'campaignId',
    filter: 'campaignIdFilter',
  },
  adGroups: {
    path: '/sp/adGroups',
    media: 'spAdGroup',
    key: 'adGroups',
    id: 'adGroupId',
    filter: 'adGroupIdFilter',
  },
  productAds: {
    path: '/sp/productAds',
    media: 'spProductAd',
    key: 'productAds',
    id: 'adId',
    filter: 'adIdFilter',
  },
  keywords: {
    path: '/sp/keywords',
    media: 'spKeyword',
    key: 'keywords',
    id: 'keywordId',
    filter: 'keywordIdFilter',
  },
  targets: {
    path: '/sp/targets',
    media: 'spTargetingClause',
    key: 'targetingClauses',
    id: 'targetId',
    filter: 'targetIdFilter',
  },
  negativeKeywords: {
    path: '/sp/negativeKeywords',
    media: 'spNegativeKeyword',
    key: 'negativeKeywords',
    id: 'keywordId',
    filter: 'negativeKeywordIdFilter',
  },
  campaignNegativeKeywords: {
    path: '/sp/campaignNegativeKeywords',
    media: 'spCampaignNegativeKeyword',
    key: 'campaignNegativeKeywords',
    id: 'keywordId',
    filter: 'campaignNegativeKeywordIdFilter',
  },
  negativeTargets: {
    path: '/sp/negativeTargets',
    media: 'spNegativeTargetingClause',
    key: 'negativeTargetingClauses',
    id: 'targetId',
    filter: 'negativeTargetIdFilter',
  },
  campaignNegativeTargets: {
    path: '/sp/campaignNegativeTargets',
    media: 'spCampaignNegativeTargetingClause',
    key: 'campaignNegativeTargetingClauses',
    id: 'targetId',
    filter: 'campaignNegativeTargetIdFilter',
  },
} as const;
export type SpEntity = keyof typeof SP;
const BATCH = 100;
const headers = (entity: SpEntity) => {
  const media = `application/vnd.${SP[entity].media}.v3+json`;
  return { accept: media, 'content-type': media };
};
// Current state of existing entities, by id. Pages through Amazon's results.
export async function spList(env: Env, a: Account, entity: SpEntity, ids: string[]) {
  const e = SP[entity],
    found = new Map<string, Record<string, unknown>>();
  for (let i = 0; i < ids.length; i += BATCH) {
    let nextToken: string | undefined;
    do {
      const response = await changeRequest(
        env,
        a,
        'ads',
        `list:${entity}`,
        adsHost(a.region) + e.path + '/list',
        {
          method: 'POST',
          headers: headers(entity),
          body: JSON.stringify({
            [e.filter]: { include: ids.slice(i, i + BATCH) },
            maxResults: 1000,
            ...(nextToken ? { nextToken } : {}),
          }),
        },
      );
      const data = (await response.json()) as Record<string, unknown>;
      for (const row of (data[e.key] as Record<string, unknown>[] | undefined) ?? [])
        found.set(String(row[e.id]), row);
      nextToken = typeof data.nextToken === 'string' && data.nextToken ? data.nextToken : undefined;
    } while (nextToken);
  }
  return found;
}
// Every entity matching a filter (by campaign, name or state), up to a cap. Read-only.
export async function spSearch(
  env: Env,
  a: Account,
  entity: SpEntity,
  filter: Record<string, unknown>,
  cap = 2000,
) {
  const e = SP[entity],
    rows: Record<string, unknown>[] = [];
  let nextToken: string | undefined;
  do {
    const response = await changeRequest(
      env,
      a,
      'ads',
      `list:${entity}`,
      adsHost(a.region) + e.path + '/list',
      {
        method: 'POST',
        headers: headers(entity),
        body: JSON.stringify({
          ...filter,
          maxResults: Math.min(1000, cap),
          ...(nextToken ? { nextToken } : {}),
        }),
      },
    );
    const data = (await response.json()) as Record<string, unknown>;
    rows.push(...((data[e.key] as Record<string, unknown>[] | undefined) ?? []));
    nextToken = typeof data.nextToken === 'string' && data.nextToken ? data.nextToken : undefined;
  } while (nextToken && rows.length < cap);
  return { rows: rows.slice(0, cap), truncated: !!nextToken || rows.length > cap };
}
const PORTFOLIO = 'application/vnd.portfoliov3+json';
export async function listPortfolios(env: Env, a: Account) {
  const rows: Record<string, unknown>[] = [];
  let nextToken: string | undefined;
  do {
    const response = await changeRequest(
      env,
      a,
      'ads',
      'portfolios',
      adsHost(a.region) + '/portfolios/list',
      {
        method: 'POST',
        headers: { accept: PORTFOLIO, 'content-type': PORTFOLIO },
        body: JSON.stringify({ maxResults: 500, ...(nextToken ? { nextToken } : {}) }),
      },
    );
    const data = (await response.json()) as {
      portfolios?: Record<string, unknown>[];
      nextToken?: string;
    };
    rows.push(...(data.portfolios ?? []));
    nextToken = data.nextToken || undefined;
  } while (nextToken && rows.length < 5000);
  return rows;
}
// Category ids for product targeting: Amazon suggests the categories the given products sit in.
const TARGETING = 'application/vnd.spproducttargeting.v3+json',
  TARGETING_OUT = 'application/vnd.spproducttargetingresponse.v3+json';
export async function categoryRecommendations(env: Env, a: Account, asins: string[]) {
  const response = await changeRequest(
    env,
    a,
    'ads',
    'categoryRecommendations',
    adsHost(a.region) + '/sp/targets/categories/recommendations',
    {
      method: 'POST',
      headers: { accept: TARGETING_OUT, 'content-type': TARGETING },
      body: JSON.stringify({ asins, includeAncestor: true }),
    },
  );
  return ((await response.json()) as { categories?: Record<string, unknown>[] }).categories ?? [];
}
// Brands inside a category, for narrowing a category target.
export async function categoryRefinements(env: Env, a: Account, categoryId: string) {
  const response = await changeRequest(
    env,
    a,
    'ads',
    'categoryRefinements',
    adsHost(a.region) + '/sp/targets/category/' + encodeURIComponent(categoryId) + '/refinements',
    { method: 'GET', headers: { accept: TARGETING_OUT } },
  );
  return (await response.json()) as { brands?: { id: string; name: string }[] };
}
type AmazonError = {
  errorType?: string;
  errorValue?: Record<string, { message?: string; reason?: string }>;
};
export function errorText(errors: AmazonError[] | undefined) {
  const first = errors?.[0];
  if (!first) return 'Amazon rejected this change.';
  const detail = first.errorType ? first.errorValue?.[first.errorType] : undefined;
  return detail?.message || detail?.reason || first.errorType || 'Amazon rejected this change.';
}
// Creates (POST) or updates (PUT) a batch. Amazon answers per item, even when some fail, so every
// item gets its own result; nothing is reported as done unless Amazon listed it as a success.
export async function spWrite(
  env: Env,
  a: Account,
  entity: SpEntity,
  method: 'POST' | 'PUT',
  rows: Record<string, unknown>[],
): Promise<ItemResult[]> {
  const e = SP[entity],
    results: ItemResult[] = [];
  for (let i = 0; i < rows.length; i += BATCH) {
    const chunk = rows.slice(i, i + BATCH);
    const response = await changeRequest(
      env,
      a,
      'ads',
      `${method}:${entity}`,
      adsHost(a.region) + e.path,
      {
        method,
        headers: headers(entity),
        body: JSON.stringify({ [e.key]: chunk }),
      },
    );
    const data = ((await response.json().catch(() => ({}))) as Record<string, unknown>)[e.key] as
      | { success?: Record<string, unknown>[]; error?: { index: number; errors?: AmazonError[] }[] }
      | undefined;
    const out: ItemResult[] = chunk.map(() => ({
      ok: false,
      message: 'Amazon did not report a result for this change.',
    }));
    for (const s of data?.success ?? []) {
      const index = Number(s.index);
      if (!(index in out)) continue;
      const id =
        s[e.id] ??
        Object.entries(s).find(
          ([k, v]) => k.endsWith('Id') && k !== 'campaignId' && k !== 'adGroupId' && v,
        )?.[1];
      out[index] = { ok: true, ...(id ? { id: String(id) } : {}) };
    }
    for (const f of data?.error ?? [])
      if (f.index in out) out[f.index] = { ok: false, message: errorText(f.errors) };
    results.push(...out);
  }
  return results;
}
