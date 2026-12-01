import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { env as bindings } from 'cloudflare:test';
import { withCloudflareDefaults } from '../../src/platform/cloudflare';
import type { Env } from '../../src/types';
import { insertAccount, resetDB } from '../helpers';
import { run } from '../../src/db/client';
import { proposeChanges, applyChangeSet, proposeUndo, saveChangeSettings } from '../../src/changes';
import { getCampaign, listCampaigns } from '../../src/changes/lookup';
const env = withCloudflareDefaults(bindings);
const ADS = 'https://advertising-api.amazon.com';
type Call = { method: string; path: string; query: URLSearchParams; body: any; accept: string };
let calls: Call[];
// A stand-in for the Brands and Display APIs, answering in each API's own shape: Brands v4 with
// string ids and a success/error block, Brands v3 and Display with number ids and per-item arrays.
let sb: { campaign: any; keywords: Record<string, any> };
let sd: { campaign: any };
const json = (body: unknown, status = 200) => Response.json(body, { status });
function fakeAmazon() {
  vi.stubGlobal('fetch', async (target: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(target)),
      method = init?.method ?? 'GET',
      body = init?.body ? JSON.parse(String(init.body)) : null,
      accept = new Headers(init?.headers).get('accept') ?? '';
    const path = url.pathname;
    calls.push({ method, path, query: url.searchParams, body, accept });
    // Sponsored Brands v4
    if (path === '/sb/v4/campaigns/list') return json({ campaigns: [sb.campaign] });
    if (path === '/sb/v4/campaigns' && method === 'PUT') {
      Object.assign(sb.campaign, body.campaigns[0]);
      return json({ campaigns: { success: [{ index: 0, campaignId: '71' }], error: [] } }, 207);
    }
    if (path === '/sb/v4/adGroups/list')
      return json({
        adGroups: [{ adGroupId: '72', campaignId: '71', name: 'Video', state: 'ENABLED' }],
      });
    if (path === '/sb/v4/ads/list')
      return json({
        ads: [
          {
            adId: '73',
            adGroupId: '72',
            campaignId: '71',
            name: 'Hero video',
            state: 'ENABLED',
            creative: { asins: ['B0AAAAAAA1'] },
          },
        ],
      });
    // Sponsored Brands v3
    if (path === '/sb/keywords' && method === 'GET') {
      const ids = url.searchParams.get('keywordIdFilter')?.split(',');
      return json(
        Object.values(sb.keywords).filter((k) => !ids || ids.includes(String(k.keywordId))),
      );
    }
    if (path === '/sb/keywords' && method === 'PUT') {
      for (const r of body) Object.assign(sb.keywords[r.keywordId], r);
      return json(
        body.map((r: any) => ({ keywordId: r.keywordId, code: 'SUCCESS' })),
        207,
      );
    }
    if (path === '/sb/keywords' && method === 'POST') {
      return json(
        body.map((r: any, i: number) => {
          const keywordId = 95 + i;
          sb.keywords[keywordId] = { ...r, keywordId, state: 'enabled' };
          return { keywordId, code: 'SUCCESS' };
        }),
        207,
      );
    }
    if (path === '/sb/negativeKeywords' && method === 'GET') return json([]);
    if (path === '/sb/negativeKeywords' && method === 'POST')
      return json([{ keywordId: 96, code: 'SUCCESS' }], 207);
    if (path === '/sb/targets/list')
      return json({
        targets: [
          {
            targetId: 91,
            adGroupId: 72,
            campaignId: 71,
            state: 'enabled',
            bid: 2,
            expressions: [{ type: 'asinSameAs', value: 'B0BBBBBBB2' }],
          },
        ],
      });
    if (/^\/sb\/targets\/\d+$/.test(path))
      return json({
        targetId: Number(path.split('/').pop()),
        adGroupId: 72,
        campaignId: 71,
        state: 'enabled',
        bid: 1.5,
        expressions: [{ type: 'asinSameAs', value: 'B0CCCCCCC3' }],
      });
    if (path === '/sb/negativeTargets/list') return json({ negativeTargets: [] });
    if (path === '/sb/targets' && method === 'POST')
      return json({
        createTargetSuccessResults: [{ targetRequestIndex: 0, targetId: 97 }],
        createTargetErrorResults: [],
      });
    // Sponsored Display
    if (path === '/sd/campaigns' && method === 'GET') return json([sd.campaign]);
    if (path === '/sd/campaigns' && method === 'PUT') {
      Object.assign(sd.campaign, body[0]);
      return json([{ code: 'SUCCESS', campaignId: 61 }], 207);
    }
    if (path === '/sd/campaigns' && method === 'POST')
      return json([{ code: 'SUCCESS', campaignId: 600 }], 207);
    if (path === '/sd/adGroups' && method === 'POST')
      return json([{ code: 'SUCCESS', adGroupId: 601 }], 207);
    if (path === '/sd/productAds' && method === 'POST')
      return json(
        body.map((_: unknown, i: number) => ({ code: 'SUCCESS', adId: 610 + i })),
        207,
      );
    if (path === '/sd/targets' && method === 'POST')
      return json(
        [
          { code: 'INVALID_ARGUMENT', description: 'Bid is below the minimum.' },
          { code: 'SUCCESS', targetId: 621 },
        ],
        207,
      );
    if (path === '/sd/negativeTargets' && method === 'POST')
      return json([{ code: 'SUCCESS', targetId: 630 }], 207);
    if (path === '/sd/adGroups' && method === 'GET')
      return json([
        {
          adGroupId: 62,
          campaignId: 61,
          name: 'Competitors',
          state: 'enabled',
          defaultBid: 1.5,
          tactic: 'T00020',
        },
      ]);
    if (path === '/sd/productAds' && method === 'GET')
      return json([
        { adId: 63, adGroupId: 62, campaignId: 61, asin: 'B0AAAAAAA1', state: 'enabled' },
      ]);
    if (path === '/sd/targets' && method === 'GET')
      return json([
        {
          targetId: 64,
          adGroupId: 62,
          campaignId: 61,
          state: 'paused',
          bid: 1.2,
          expressionType: 'manual',
          expression: [{ type: 'asinCategorySameAs', value: '777' }],
        },
      ]);
    if (path === '/sd/negativeTargets' && method === 'GET') return json([]);
    throw new Error('Unexpected Amazon call ' + method + ' ' + path);
  });
}
beforeEach(async () => {
  await resetDB(env);
  await run(env.DB, 'INSERT OR IGNORE INTO control_change_settings(id) VALUES(1)');
  await saveChangeSettings(env, {
    chatApproval: false,
    maxItems: 300,
    maxBidChangePct: 50,
    maxBudgetIncreasePct: 100,
  });
  await insertAccount(env, 'acct_ads', 'ads');
  await env.TOKENS.put(
    'access:acct_ads:1',
    JSON.stringify({ token: 'tok', clientId: 'client', expiresAt: Date.now() + 3600000 }),
  );
  calls = [];
  sb = {
    campaign: {
      campaignId: '71',
      name: 'SB | Brand video',
      state: 'ENABLED',
      budget: 500,
      budgetType: 'DAILY',
    },
    keywords: {
      81: {
        keywordId: 81,
        adGroupId: 72,
        campaignId: 71,
        keywordText: 'phone case',
        matchType: 'broad',
        state: 'enabled',
        bid: 3,
      },
    },
  };
  sd = {
    campaign: {
      campaignId: 61,
      name: 'SD | Competitors',
      state: 'enabled',
      budget: 200,
      budgetType: 'daily',
      tactic: 'T00020',
    },
  };
  fakeAmazon();
});
afterEach(() => vi.unstubAllGlobals());
const sent = (method: string, path: string) =>
  calls.find((c) => c.method === method && c.path === path)!;
it('changes Sponsored Brands campaigns and keywords, adds to them, and undoes', async () => {
  const set = await proposeChanges(env, {
    accountId: 'acct_ads',
    title: 'Rein in Brands',
    reason: 'Brands ACoS is far above target',
    items: [
      { type: 'sb_campaign', campaignId: '71', state: 'PAUSED', dailyBudget: 400 },
      { type: 'sb_keyword', keywordId: '81', bid: 2.5 },
      {
        type: 'sb_new_keyword',
        campaignId: '71',
        adGroupId: '72',
        keywordText: 'a36 cover',
        matchType: 'EXACT',
        bid: 2,
      },
      {
        type: 'sb_new_negative_keyword',
        campaignId: '71',
        adGroupId: '72',
        keywordText: 'free',
        matchType: 'NEGATIVE_EXACT',
      },
      { type: 'sb_new_target', campaignId: '71', adGroupId: '72', asin: 'B0CCCCCCC3', bid: 1.5 },
    ],
  });
  expect(set.items.map((i) => i.label)).toEqual([
    'Brands campaign “SB | Brand video”: status ENABLED → PAUSED, daily budget 500.00 USD → 400.00 USD',
    'Brands keyword “phone case” (broad): bid 3.00 USD → 2.50 USD',
    'New Brands keyword “a36 cover” (exact), bid 2.00 USD',
    'Brands negative exact “free”',
    'Brands target product B0CCCCCCC3, bid 1.50 USD',
  ]);
  const done = await applyChangeSet(env, set.id);
  expect(done.status).toBe('applied');
  expect(sent('PUT', '/sb/v4/campaigns').body).toEqual({
    campaigns: [{ campaignId: '71', state: 'PAUSED', budget: 400 }],
  });
  expect(sent('PUT', '/sb/keywords').body).toEqual([
    { keywordId: 81, adGroupId: 72, campaignId: 71, bid: 2.5 },
  ]);
  expect(sent('PUT', '/sb/keywords').accept).toBe('application/vnd.sbkeywordresponse.v3+json');
  expect(sent('POST', '/sb/keywords').body).toEqual([
    { adGroupId: 72, campaignId: 71, bid: 2, keywordText: 'a36 cover', matchType: 'exact' },
  ]);
  expect(sent('POST', '/sb/negativeKeywords').body).toEqual([
    { adGroupId: 72, campaignId: 71, keywordText: 'free', matchType: 'negativeExact' },
  ]);
  expect(sent('POST', '/sb/targets').body).toEqual({
    targets: [
      {
        adGroupId: 72,
        campaignId: 71,
        bid: 1.5,
        expressions: [{ type: 'asinSameAs', value: 'B0CCCCCCC3' }],
      },
    ],
  });
  const undo = await proposeUndo(env, set.id);
  expect(undo.items.map((i) => i.label)).toEqual(
    expect.arrayContaining([
      'Brands campaign “SB | Brand video”: status PAUSED → ENABLED, daily budget 400.00 USD → 500.00 USD',
      'Brands keyword “phone case” (broad): bid 2.50 USD → 3.00 USD',
      'Brands keyword “a36 cover” (exact): status ENABLED → PAUSED',
      'Brands target 97: status ENABLED → PAUSED',
    ]),
  );
});
it('builds a Sponsored Display campaign and records Amazon’s answer per item', async () => {
  const set = await proposeChanges(env, {
    accountId: 'acct_ads',
    title: 'Display on competitors',
    reason: 'Show the A36 case on rival pages',
    items: [
      {
        type: 'sd_new_campaign',
        key: 'sd',
        name: 'SD | A36 | PT',
        dailyBudget: 300,
        startDate: '2026-11-01',
      },
      { type: 'sd_new_ad_group', key: 'g', campaignId: '$sd', name: 'Rivals', defaultBid: 1.2 },
      { type: 'sd_new_product_ad', campaignId: '$sd', adGroupId: '$g', asin: 'B0AAAAAAA1' },
      { type: 'sd_new_target', campaignId: '$sd', adGroupId: '$g', asin: 'B0DDDDDDD4', bid: 0.01 },
      {
        type: 'sd_new_category_target',
        campaignId: '$sd',
        adGroupId: '$g',
        categoryId: '777',
        categoryName: 'Basic Cases',
        ratingMax: 3.5,
        bid: 1,
      },
      {
        type: 'sd_new_negative_target',
        campaignId: '$sd',
        adGroupId: '$g',
        brandId: '901',
        brandName: 'Own brand',
      },
      { type: 'sd_campaign', campaignId: '61', state: 'PAUSED' },
    ],
  });
  expect(set.items.map((i) => i.label)).toEqual([
    'New Display campaign “SD | A36 | PT” (product targeting), daily budget 300.00 USD',
    'New Display ad group “Rivals”, default bid 1.20 USD',
    'Display: advertise B0AAAAAAA1',
    'Display target product B0DDDDDDD4, bid 0.01 USD',
    'Display target category “Basic Cases” (rating under 3.5★), bid 1.00 USD',
    'Display: Exclude brand “Own brand”',
    'Display campaign “SD | Competitors”: status ENABLED → PAUSED',
  ]);
  const done = await applyChangeSet(env, set.id);
  expect(done.status).toBe('partly_applied');
  expect(done.items[3]!.result).toEqual({
    ok: false,
    message: 'INVALID_ARGUMENT: Bid is below the minimum.',
  });
  expect(done.items[4]!.result).toEqual({ ok: true, id: '621' });
  expect(sent('POST', '/sd/campaigns').body).toEqual([
    {
      state: 'enabled',
      name: 'SD | A36 | PT',
      budget: 300,
      budgetType: 'daily',
      tactic: 'T00020',
      costType: 'cpc',
      startDate: '20261101',
    },
  ]);
  expect(sent('POST', '/sd/adGroups').body).toEqual([
    {
      campaignId: 600,
      state: 'enabled',
      name: 'Rivals',
      defaultBid: 1.2,
      bidOptimization: 'clicks',
    },
  ]);
  expect(sent('POST', '/sd/productAds').body).toEqual([
    { adGroupId: 601, campaignId: 600, state: 'enabled', asin: 'B0AAAAAAA1' },
  ]);
  expect(sent('POST', '/sd/targets').body).toEqual([
    {
      adGroupId: 601,
      state: 'enabled',
      bid: 0.01,
      expressionType: 'manual',
      expression: [{ type: 'asinSameAs', value: 'B0DDDDDDD4' }],
    },
    {
      adGroupId: 601,
      state: 'enabled',
      bid: 1,
      expressionType: 'manual',
      expression: [
        { type: 'asinCategorySameAs', value: '777' },
        { type: 'asinReviewRatingLessThan', value: '3.5' },
      ],
    },
  ]);
  expect(sent('POST', '/sd/negativeTargets').body).toEqual([
    {
      adGroupId: 601,
      state: 'enabled',
      expressionType: 'manual',
      expression: [{ type: 'asinBrandSameAs', value: '901' }],
    },
  ]);
  expect(sent('PUT', '/sd/campaigns').body).toEqual([{ campaignId: 61, state: 'paused' }]);
});
it('looks up Brands and Display campaigns live, in the same shape as Products', async () => {
  expect(
    (await listCampaigns(env, { accountId: 'acct_ads', adProduct: 'SD', name: 'compet' }))
      .campaigns,
  ).toEqual([
    expect.objectContaining({
      campaignId: '61',
      state: 'ENABLED',
      dailyBudget: 200,
      targetingType: 'PRODUCT',
    }),
  ]);
  const brands = await getCampaign(env, {
    accountId: 'acct_ads',
    adProduct: 'SB',
    campaignId: '71',
  });
  expect(brands.campaign).toMatchObject({ name: 'SB | Brand video', dailyBudget: 500 });
  expect(brands.adGroups[0]).toMatchObject({
    adGroupId: '72',
    productAds: [{ adId: '73', name: 'Hero video', asins: ['B0AAAAAAA1'], state: 'ENABLED' }],
    keywords: [
      { keywordId: '81', keywordText: 'phone case', matchType: 'BROAD', bid: 3, state: 'ENABLED' },
    ],
    targets: [{ targetId: '91', target: 'product B0BBBBBBB2', bid: 2, state: 'ENABLED' }],
  });
  expect(sent('POST', '/sb/targets/list').body.filters).toEqual([
    { filterType: 'CAMPAIGN_ID', values: [71] },
    { filterType: 'TARGETING_STATE', values: ['enabled', 'paused'] },
  ]);
  const display = await getCampaign(env, {
    accountId: 'acct_ads',
    adProduct: 'SD',
    campaignId: '61',
  });
  expect(display.adGroups[0]).toMatchObject({
    adGroupId: '62',
    defaultBid: 1.5,
    productAds: [{ adId: '63', asin: 'B0AAAAAAA1' }],
    targets: [{ targetId: '64', target: 'category 777', state: 'PAUSED' }],
  });
  expect(sent('GET', '/sd/adGroups').query.get('stateFilter')).toBe('enabled, paused');
});
it('refuses an id a JSON number cannot hold, instead of sending it rounded', async () => {
  const set = await proposeChanges(env, {
    accountId: 'acct_ads',
    title: 'Huge id',
    reason: 'test',
    items: [
      {
        type: 'sd_new_negative_target',
        campaignId: '61',
        adGroupId: '90071992547409931',
        asin: 'B0AAAAAAA1',
      },
    ],
  });
  const done = await applyChangeSet(env, set.id);
  expect(done.items[0]!.result).toMatchObject({
    ok: false,
    message: expect.stringContaining('cannot be sent'),
  });
  expect(calls.some((c) => c.method === 'POST')).toBe(false);
});
