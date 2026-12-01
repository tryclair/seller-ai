import type { Account, Env } from '../types';
import { adsHost } from '../amazon/marketplaces';
import { changeRequest } from './http';
import type { ItemResult } from './types';
import { arrayResults, intId, lower, toCamel, type Row } from './wire';
// Sponsored Display (API v3): plain JSON, ids as numbers, lower-case states, and an array reply
// with one { code, description, <id> } per item, in request order.
export const SD = {
  campaigns: { path: '/sd/campaigns', id: 'campaignId', filter: 'campaignIdFilter' },
  adGroups: { path: '/sd/adGroups', id: 'adGroupId', filter: 'adGroupIdFilter' },
  productAds: { path: '/sd/productAds', id: 'adId', filter: 'adIdFilter' },
  targets: { path: '/sd/targets', id: 'targetId', filter: 'targetIdFilter' },
  negativeTargets: {
    path: '/sd/negativeTargets',
    id: 'targetId',
    filter: 'negativeTargetIdFilter',
  },
} as const;
export type SdEntity = keyof typeof SD;
const JSON_TYPE = { accept: 'application/json', 'content-type': 'application/json' };
const PAGE = 100;
async function get(
  env: Env,
  a: Account,
  entity: SdEntity,
  query: Record<string, string>,
  cap: number,
) {
  const rows: Row[] = [];
  for (let start = 0; rows.length < cap; start += PAGE) {
    const qs = new URLSearchParams({ ...query, startIndex: String(start), count: String(PAGE) });
    const response = await changeRequest(
      env,
      a,
      'ads',
      `sd:list:${entity}`,
      `${adsHost(a.region)}${SD[entity].path}?${qs}`,
      { method: 'GET', headers: { accept: 'application/json' } },
    );
    const page = (await response.json()) as Row[];
    rows.push(...(Array.isArray(page) ? page : []));
    if (!Array.isArray(page) || page.length < PAGE) break;
  }
  return rows.slice(0, cap);
}
// Current rows by id, for the value before an edit.
export async function sdList(env: Env, a: Account, entity: SdEntity, ids: string[]) {
  const found = new Map<string, Row>();
  for (let i = 0; i < ids.length; i += PAGE)
    for (const row of await get(
      env,
      a,
      entity,
      { [SD[entity].filter]: ids.slice(i, i + PAGE).join(',') },
      PAGE,
    ))
      found.set(String(row[SD[entity].id]), row);
  return found;
}
// Everything under one campaign that is enabled or paused.
export const sdByCampaign = (
  env: Env,
  a: Account,
  entity: SdEntity,
  campaignId: string,
  cap = 2000,
) => get(env, a, entity, { campaignIdFilter: campaignId, stateFilter: 'enabled, paused' }, cap);
export async function sdSearch(
  env: Env,
  a: Account,
  query: { name?: string; portfolioId?: string },
) {
  return get(
    env,
    a,
    'campaigns',
    {
      stateFilter: 'enabled, paused',
      ...(query.name ? { name: query.name } : {}),
      ...(query.portfolioId ? { portfolioIdFilter: query.portfolioId } : {}),
    },
    500,
  );
}
// Rows come in the engine's own shape (string ids, ENABLED/PAUSED, dailyBudget, SP-style
// predicate names) and leave in Display's.
function wire(entity: SdEntity, method: 'POST' | 'PUT', r: Row): Row {
  const out: Row = {};
  const id = (k: string) => r[k] !== undefined && (out[k] = intId(r[k]));
  id(SD[entity].id);
  if (entity !== 'campaigns') id('adGroupId');
  if (entity === 'productAds' && method === 'POST') id('campaignId');
  if (entity === 'adGroups' && method === 'POST') id('campaignId');
  if (r.state !== undefined) out.state = lower(r.state);
  for (const k of ['name', 'bid', 'defaultBid', 'asin', 'sku', 'bidOptimization'])
    if (r[k] !== undefined) out[k] = r[k];
  if (r.portfolioId !== undefined) out.portfolioId = intId(r.portfolioId);
  if (r.dailyBudget !== undefined) {
    out.budget = r.dailyBudget;
    out.budgetType = 'daily';
  }
  if (entity === 'campaigns' && method === 'POST') {
    out.tactic = 'T00020';
    out.costType = 'cpc';
    out.startDate = String(r.startDate).replaceAll('-', '');
  }
  if (r.expression) {
    out.expressionType = 'manual';
    out.expression = toCamel(r.expression as { type: string; value?: string }[]);
  }
  return out;
}
export async function sdWrite(
  env: Env,
  a: Account,
  entity: SdEntity,
  method: 'POST' | 'PUT',
  rows: Row[],
): Promise<ItemResult[]> {
  const results: ItemResult[] = [];
  for (let i = 0; i < rows.length; i += PAGE) {
    const chunk = rows.slice(i, i + PAGE);
    const response = await changeRequest(
      env,
      a,
      'ads',
      `sd:${method}:${entity}`,
      adsHost(a.region) + SD[entity].path,
      {
        method,
        headers: JSON_TYPE,
        body: JSON.stringify(chunk.map((r) => wire(entity, method, r))),
      },
    );
    results.push(
      ...arrayResults(await response.json().catch(() => null), chunk.length, SD[entity].id),
    );
  }
  return results;
}
