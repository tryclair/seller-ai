import type { Account, Env } from '../types';
import { adsHost } from '../amazon/marketplaces';
import { changeRequest } from './http';
import { errorText } from './ads';
import type { ItemResult } from './types';
import { arrayResults, intId, lower, NOT_UNDERSTOOD, toCamel, type Row } from './wire';
// Sponsored Brands. Campaigns, ad groups and ads use API v4 (string ids, upper-case states, a
// success/error reply by index). Keywords, targets and negatives use API v3 (number ids,
// lower-case states, and their own reply shapes).
export type SbEntity =
  | 'campaigns'
  | 'adGroups'
  | 'ads'
  | 'keywords'
  | 'targets'
  | 'negativeKeywords'
  | 'negativeTargets';
const V4 = {
  campaigns: {
    path: '/sb/v4/campaigns',
    media: 'sbcampaignresource',
    key: 'campaigns',
    id: 'campaignId',
    filter: 'campaignIdFilter',
  },
  adGroups: {
    path: '/sb/v4/adGroups',
    media: 'sbadgroupresource',
    key: 'adGroups',
    id: 'adGroupId',
    filter: 'adGroupIdFilter',
  },
  ads: { path: '/sb/v4/ads', media: 'sbadresource', key: 'ads', id: 'adId', filter: 'adIdFilter' },
} as const;
const ID: Record<SbEntity, string> = {
  campaigns: 'campaignId',
  adGroups: 'adGroupId',
  ads: 'adId',
  keywords: 'keywordId',
  targets: 'targetId',
  negativeKeywords: 'keywordId',
  negativeTargets: 'targetId',
};
const BATCH = 100;
type V4Entity = keyof typeof V4;
const isV4 = (e: SbEntity): e is V4Entity => e in V4;
const v4Headers = (e: V4Entity) => {
  const media = `application/vnd.${V4[e].media}.v4+json`;
  return { accept: media, 'content-type': media };
};
const call = (env: Env, a: Account, op: string, path: string, init: RequestInit) =>
  changeRequest(env, a, 'ads', `sb:${op}`, adsHost(a.region) + path, init);
async function v4List(env: Env, a: Account, e: V4Entity, filter: Row, cap: number) {
  const rows: Row[] = [];
  let nextToken: string | undefined;
  do {
    const response = await call(env, a, `list:${e}`, V4[e].path + '/list', {
      method: 'POST',
      headers: v4Headers(e),
      body: JSON.stringify({ ...filter, maxResults: 100, ...(nextToken ? { nextToken } : {}) }),
    });
    const data = (await response.json()) as Row;
    rows.push(...((data[V4[e].key] as Row[] | undefined) ?? []));
    nextToken = typeof data.nextToken === 'string' && data.nextToken ? data.nextToken : undefined;
  } while (nextToken && rows.length < cap);
  return rows.slice(0, cap);
}
async function v3Get(
  env: Env,
  a: Account,
  e: 'keywords' | 'negativeKeywords',
  query: Row,
  cap: number,
) {
  const accept =
    e === 'keywords'
      ? 'application/vnd.sbkeyword.v3.2+json'
      : 'application/vnd.sbnegativekeyword.v3.2+json';
  const rows: Row[] = [];
  for (let start = 0; rows.length < cap; start += BATCH) {
    const qs = new URLSearchParams({
      ...(query as Record<string, string>),
      startIndex: String(start),
      count: String(BATCH),
    });
    const response = await call(env, a, `list:${e}`, `/sb/${e}?${qs}`, {
      method: 'GET',
      headers: { accept },
    });
    const page = (await response.json()) as Row[];
    rows.push(...(Array.isArray(page) ? page : []));
    if (!Array.isArray(page) || page.length < BATCH) break;
  }
  return rows.slice(0, cap);
}
async function targetList(
  env: Env,
  a: Account,
  e: 'targets' | 'negativeTargets',
  filters: Row[],
  cap: number,
) {
  const accept = `application/vnd.${e === 'targets' ? 'sblisttargetsresponse' : 'sblistnegativetargetsresponse'}.v3.2+json`;
  const rows: Row[] = [];
  let nextToken: string | undefined;
  do {
    const response = await call(env, a, `list:${e}`, `/sb/${e}/list`, {
      method: 'POST',
      headers: { accept, 'content-type': 'application/json' },
      body: JSON.stringify({ filters, maxResults: 100, ...(nextToken ? { nextToken } : {}) }),
    });
    const data = (await response.json()) as Row;
    rows.push(...((data[e] as Row[] | undefined) ?? []));
    nextToken = typeof data.nextToken === 'string' && data.nextToken ? data.nextToken : undefined;
  } while (nextToken && rows.length < cap);
  return rows.slice(0, cap);
}
// Current rows by id, for the value before an edit.
export async function sbList(env: Env, a: Account, e: SbEntity, ids: string[]) {
  const found = new Map<string, Row>();
  const keep = (rows: Row[]) => rows.forEach((r) => found.set(String(r[ID[e]]), r));
  for (let i = 0; i < ids.length; i += BATCH) {
    const chunk = ids.slice(i, i + BATCH);
    if (isV4(e)) keep(await v4List(env, a, e, { [V4[e].filter]: { include: chunk } }, BATCH));
    else if (e === 'keywords')
      keep(await v3Get(env, a, e, { keywordIdFilter: chunk.join(',') }, BATCH));
    else if (e === 'targets')
      for (const id of chunk) {
        const response = await call(env, a, 'get:targets', `/sb/targets/${intId(id)}`, {
          method: 'GET',
          headers: { accept: 'application/vnd.sbtarget.v3+json' },
        });
        keep([(await response.json()) as Row]);
      }
  }
  return found;
}
// Everything under one campaign that is enabled or paused.
export async function sbByCampaign(
  env: Env,
  a: Account,
  e: SbEntity,
  campaignId: string,
  cap = 2000,
) {
  if (isV4(e))
    return v4List(
      env,
      a,
      e,
      {
        campaignIdFilter: { include: [campaignId] },
        stateFilter: { include: ['ENABLED', 'PAUSED'] },
      },
      cap,
    );
  if (e === 'keywords' || e === 'negativeKeywords')
    return v3Get(
      env,
      a,
      e,
      {
        campaignIdFilter: campaignId,
        ...(e === 'keywords' ? { stateFilter: 'enabled,paused' } : {}),
      },
      cap,
    );
  return targetList(
    env,
    a,
    e,
    [
      { filterType: 'CAMPAIGN_ID', values: [intId(campaignId)] },
      { filterType: 'TARGETING_STATE', values: ['enabled', 'paused'] },
    ],
    cap,
  );
}
export const sbSearch = (env: Env, a: Account, query: { name?: string; portfolioId?: string }) =>
  v4List(
    env,
    a,
    'campaigns',
    {
      stateFilter: { include: ['ENABLED', 'PAUSED'] },
      ...(query.name
        ? { nameFilter: { queryTermMatchType: 'BROAD_MATCH', include: [query.name] } }
        : {}),
      ...(query.portfolioId ? { portfolioIdFilter: { include: [query.portfolioId] } } : {}),
    },
    500,
  );
// Rows come in the engine's own shape and leave in Brands'.
function v4Row(e: V4Entity, r: Row): Row {
  const out: Row = { [V4[e].id]: String(r[V4[e].id]) };
  if (r.state !== undefined) out.state = String(r.state).toUpperCase();
  if (r.dailyBudget !== undefined) out.budget = r.dailyBudget;
  if (r.portfolioId !== undefined) out.portfolioId = String(r.portfolioId);
  return out;
}
function v3Row(e: SbEntity, r: Row): Row {
  const out: Row = {};
  for (const k of [ID[e], 'adGroupId', 'campaignId']) if (r[k] !== undefined) out[k] = intId(r[k]);
  if (r.state !== undefined) out.state = lower(r.state);
  if (r.bid !== undefined) out.bid = r.bid;
  if (r.keywordText !== undefined) out.keywordText = r.keywordText;
  if (r.matchType !== undefined)
    out.matchType = String(r.matchType)
      .toLowerCase()
      .replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
  if (r.expression) out.expressions = toCamel(r.expression as { type: string; value?: string }[]);
  return out;
}
function v4Results(data: Row, key: string, id: string, count: number): ItemResult[] {
  const block = data[key] as
    { success?: Row[]; error?: { index: number; errors?: never[] }[] } | undefined;
  const out: ItemResult[] = Array.from({ length: count }, () => ({
    ok: false,
    message: NOT_UNDERSTOOD,
  }));
  for (const s of block?.success ?? [])
    if (Number(s.index) in out)
      out[Number(s.index)] = { ok: true, ...(s[id] ? { id: String(s[id]) } : {}) };
  for (const f of block?.error ?? [])
    if (f.index in out) out[f.index] = { ok: false, message: errorText(f.errors) };
  return out;
}
// The v3 target replies: { <verb>TargetSuccessResults, <verb>TargetErrorResults } by request index.
function targetResults(data: Row, verb: 'create' | 'update', count: number): ItemResult[] {
  const out: ItemResult[] = Array.from({ length: count }, () => ({
    ok: false,
    message: NOT_UNDERSTOOD,
  }));
  for (const s of (data?.[`${verb}TargetSuccessResults`] as Row[] | undefined) ?? [])
    if (Number(s.targetRequestIndex) in out)
      out[Number(s.targetRequestIndex)] = {
        ok: true,
        ...(s.targetId != null ? { id: String(s.targetId) } : {}),
      };
  for (const f of (data?.[`${verb}TargetErrorResults`] as Row[] | undefined) ?? [])
    if (Number(f.targetRequestIndex) in out)
      out[Number(f.targetRequestIndex)] = {
        ok: false,
        message: `${String(f.code)}${f.details ? ': ' + String(f.details) : ''}`,
      };
  return out;
}
const KEYWORD_REPLY = 'application/vnd.sbkeywordresponse.v3+json';
export async function sbWrite(
  env: Env,
  a: Account,
  e: SbEntity,
  method: 'POST' | 'PUT',
  rows: Row[],
): Promise<ItemResult[]> {
  const results: ItemResult[] = [];
  for (let i = 0; i < rows.length; i += BATCH) {
    const chunk = rows.slice(i, i + BATCH);
    const send = (path: string, accept: string, body: unknown, ctype = 'application/json') =>
      call(env, a, `${method}:${e}`, path, {
        method,
        headers: { accept, 'content-type': ctype },
        body: JSON.stringify(body),
      }).then((r) => r.json().catch(() => null) as Promise<Row>);
    if (isV4(e)) {
      const media = v4Headers(e).accept;
      const data = await send(
        V4[e].path,
        media,
        { [V4[e].key]: chunk.map((r) => v4Row(e, r)) },
        media,
      );
      results.push(...v4Results(data ?? {}, V4[e].key, V4[e].id, chunk.length));
    } else if (e === 'keywords' || e === 'negativeKeywords') {
      const data = await send(
        `/sb/${e}`,
        KEYWORD_REPLY,
        chunk.map((r) => v3Row(e, r)),
      );
      results.push(...arrayResults(data, chunk.length, 'keywordId'));
    } else {
      const accept =
        method === 'PUT'
          ? 'application/vnd.updatetargetsresponse.v3+json'
          : e === 'targets'
            ? 'application/vnd.sbcreatetargetsresponse.v3+json'
            : 'application/vnd.sbcreatenegativetargetsrequest.v3+json';
      const data = await send(`/sb/${e}`, accept, { [e]: chunk.map((r) => v3Row(e, r)) });
      results.push(
        ...targetResults(data ?? {}, method === 'PUT' ? 'update' : 'create', chunk.length),
      );
    }
  }
  return results;
}
