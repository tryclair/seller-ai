import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SELF, env as bindings } from 'cloudflare:test';
import { withCloudflareDefaults } from '../../src/platform/cloudflare';
import type { Env } from '../../src/types';
import { insertAccount, resetDB } from '../helpers';
import { run } from '../../src/db/client';
import { proposeChanges, applyChangeSet, proposeUndo, saveChangeSettings } from '../../src/changes';
import {
  listCampaigns,
  getCampaign,
  portfolios,
  findCategories,
  categoryBrands,
} from '../../src/changes/lookup';
const env = withCloudflareDefaults(bindings);
const ADS = 'https://advertising-api.amazon.com';
type Call = { method: string; url: string; body: Record<string, unknown> | null };
let calls: Call[];
// A stand-in for the live ads account: one campaign with an ad group, an ad, a keyword and targets.
let campaign: Record<string, unknown>;
const json = (body: unknown, status = 200) => Response.json(body, { status });
const created = (key: string, idKey: string, id: string, count = 1) =>
  json(
    {
      [key]: {
        success: Array.from({ length: count }, (_, index) => ({
          index,
          [idKey]: String(Number(id) + index),
        })),
        error: [],
      },
    },
    207,
  );
function fakeAmazon() {
  vi.stubGlobal('fetch', async (target: RequestInfo | URL, init?: RequestInit) => {
    const url = String(target),
      method = init?.method ?? 'GET',
      body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
    calls.push({ method, url, body });
    const byCampaign = (rows: Record<string, unknown>[]) => {
      const ids = (body?.campaignIdFilter as { include?: string[] } | undefined)?.include;
      return ids ? rows.filter((r) => ids.includes(String(r.campaignId))) : rows;
    };
    if (url === ADS + '/sp/campaigns/list') {
      const name = (body?.nameFilter as { include?: string[] } | undefined)?.include?.[0];
      const rows = byCampaign([campaign]).filter(
        (c) => !name || String(c.name).toLowerCase().includes(name.toLowerCase()),
      );
      return json({ campaigns: rows });
    }
    if (url === ADS + '/sp/adGroups/list')
      return json({
        adGroups: byCampaign([
          { adGroupId: '20', campaignId: '10', name: 'Clear', state: 'ENABLED', defaultBid: 5 },
        ]),
      });
    if (url === ADS + '/sp/productAds/list')
      return json({
        productAds: byCampaign([
          { adId: '30', adGroupId: '20', campaignId: '10', asin: 'B0AAAAAAA1', state: 'ENABLED' },
        ]),
      });
    if (url === ADS + '/sp/keywords/list')
      return json({
        keywords: byCampaign([
          {
            keywordId: '40',
            adGroupId: '20',
            campaignId: '10',
            keywordText: 'a36 cover',
            matchType: 'BROAD',
            bid: 6,
            state: 'ENABLED',
          },
        ]),
      });
    if (url === ADS + '/sp/targets/list')
      return json({
        targetingClauses: byCampaign([
          {
            targetId: '50',
            adGroupId: '20',
            campaignId: '10',
            expressionType: 'MANUAL',
            expression: [
              { type: 'ASIN_CATEGORY_SAME_AS', value: '777' },
              { type: 'ASIN_PRICE_BETWEEN', value: '100-500' },
            ],
            bid: 4,
            state: 'ENABLED',
          },
        ]),
      });
    if (
      /\/sp\/(negativeKeywords|negativeTargets|campaignNegativeKeywords|campaignNegativeTargets)\/list$/.test(
        url,
      )
    )
      return json({
        [url.includes('campaignNegativeKeywords')
          ? 'campaignNegativeKeywords'
          : url.includes('campaignNegativeTargets')
            ? 'campaignNegativeTargetingClauses'
            : url.includes('negativeKeywords')
              ? 'negativeKeywords'
              : 'negativeTargetingClauses']: url.includes('campaignNegativeKeywords')
          ? [{ campaignId: '10', keywordText: 'free', matchType: 'NEGATIVE_EXACT' }]
          : [],
      });
    if (url === ADS + '/portfolios/list')
      return json({
        portfolios: [
          { portfolioId: '61', name: 'TOP 100 / Exact', state: 'ENABLED' },
          { portfolioId: '62', name: 'Old models', state: 'ARCHIVED' },
        ],
      });
    if (url === ADS + '/sp/targets/categories/recommendations')
      return json({
        categories: [
          {
            id: '777',
            name: 'Basic Cases',
            path: 'Electronics/Cases/Basic Cases',
            canBeTargeted: true,
          },
          { id: '700', name: 'Electronics', path: 'Electronics', canBeTargeted: false },
        ],
      });
    if (url === ADS + '/sp/targets/category/777/refinements')
      return json({
        brands: [
          { id: '901', name: 'Spigen' },
          { id: '902', name: 'Ringke' },
        ],
      });
    if (url === ADS + '/sp/campaigns' && method === 'POST')
      return created('campaigns', 'campaignId', '100');
    if (url === ADS + '/sp/campaigns' && method === 'PUT') {
      const rows = body!.campaigns as Record<string, unknown>[];
      for (const r of rows) Object.assign(campaign, r);
      return json(
        {
          campaigns: {
            success: rows.map((r, index) => ({ index, campaignId: r.campaignId })),
            error: [],
          },
        },
        207,
      );
    }
    if (url === ADS + '/sp/adGroups' && method === 'POST')
      return created('adGroups', 'adGroupId', '200');
    if (url === ADS + '/sp/targets' && method === 'POST')
      return created('targetingClauses', 'targetId', '500', (body!.targetingClauses as []).length);
    throw new Error('Unexpected Amazon call ' + method + ' ' + url);
  });
}
beforeEach(async () => {
  await resetDB(env);
  await run(env.DB, 'INSERT OR IGNORE INTO control_change_settings(id) VALUES(1)');
  await saveChangeSettings(env, { chatApproval: false, maxItems: 300, maxBidChangePct: 50 });
  await insertAccount(env, 'acct_ads', 'ads');
  await insertAccount(env, 'seller_1', 'seller');
  await env.TOKENS.put(
    'access:acct_ads:1',
    JSON.stringify({ token: 'tok', clientId: 'client', expiresAt: Date.now() + 3600000 }),
  );
  calls = [];
  campaign = {
    campaignId: '10',
    name: 'Manu | Samsung A36 | KW',
    targetingType: 'MANUAL',
    state: 'ENABLED',
    budget: { budget: 1500, budgetType: 'DAILY' },
    dynamicBidding: { strategy: 'LEGACY_FOR_SALES' },
    startDate: '2026-09-01',
  };
  fakeAmazon();
});
afterEach(() => vi.unstubAllGlobals());
it('looks up live campaigns, one campaign’s structure, portfolios, categories and brands', async () => {
  const found = await listCampaigns(env, { accountId: 'acct_ads', name: 'a36' });
  expect(found.campaigns).toEqual([
    expect.objectContaining({
      campaignId: '10',
      name: 'Manu | Samsung A36 | KW',
      dailyBudget: 1500,
      biddingStrategy: 'LEGACY_FOR_SALES',
      portfolioId: null,
    }),
  ]);
  expect(calls[0]!.body).toMatchObject({
    stateFilter: { include: ['ENABLED', 'PAUSED'] },
    nameFilter: { queryTermMatchType: 'BROAD_MATCH', include: ['a36'] },
  });
  expect((await listCampaigns(env, { accountId: 'acct_ads', name: 'iphone' })).campaigns).toEqual(
    [],
  );
  const structure = await getCampaign(env, { accountId: 'acct_ads', campaignId: '10' });
  expect(structure.adGroups).toEqual([
    {
      adGroupId: '20',
      name: 'Clear',
      state: 'ENABLED',
      defaultBid: 5,
      productAds: [{ adId: '30', asin: 'B0AAAAAAA1', sku: null, state: 'ENABLED' }],
      keywords: [
        { keywordId: '40', keywordText: 'a36 cover', matchType: 'BROAD', bid: 6, state: 'ENABLED' },
      ],
      targets: [
        {
          targetId: '50',
          expressionType: 'MANUAL',
          target: 'category 777, price between 100-500',
          bid: 4,
          state: 'ENABLED',
        },
      ],
      negativeKeywords: [],
      negativeTargets: [],
    },
  ]);
  expect(structure.campaignNegativeKeywords).toEqual([
    { keywordText: 'free', matchType: 'NEGATIVE_EXACT' },
  ]);
  await expect(getCampaign(env, { accountId: 'acct_ads', campaignId: '99' })).rejects.toMatchObject(
    { code: 'not_found' },
  );
  expect((await portfolios(env, { accountId: 'acct_ads' })).portfolios).toEqual([
    { portfolioId: '61', name: 'TOP 100 / Exact', state: 'ENABLED', budget: null },
  ]);
  expect(
    (await findCategories(env, { accountId: 'acct_ads', asins: ['B0AAAAAAA1'] })).categories,
  ).toEqual([{ categoryId: '777', name: 'Basic Cases', path: 'Electronics/Cases/Basic Cases' }]);
  const recommend = calls.find((c) => c.url.endsWith('/categories/recommendations'))!;
  expect(recommend.body).toEqual({ asins: ['B0AAAAAAA1'], includeAncestor: true });
  expect(
    (await categoryBrands(env, { accountId: 'acct_ads', categoryId: '777', search: 'spi' })).brands,
  ).toEqual([{ brandId: '901', name: 'Spigen' }]);
  await expect(listCampaigns(env, { accountId: 'seller_1' })).rejects.toMatchObject({
    code: 'wrong_account',
  });
  expect(calls.every((c) => c.method !== 'PUT' && !/\/sp\/[a-zA-Z]+$/.test(c.url))).toBe(true);
});
it('builds a campaign in a portfolio with category targets', async () => {
  const set = await proposeChanges(env, {
    accountId: 'acct_ads',
    title: 'A36 product targeting',
    reason: 'Target the case category',
    items: [
      {
        type: 'ads_new_campaign',
        key: 'pt',
        name: 'Manu | Samsung A36 | PT',
        targetingType: 'MANUAL',
        dailyBudget: 800,
        portfolioId: '61',
      },
      { type: 'ads_new_ad_group', key: 'g', campaignId: '$pt', name: 'Clear', defaultBid: 5 },
      {
        type: 'ads_new_category_target',
        campaignId: '$pt',
        adGroupId: '$g',
        categoryId: '777',
        categoryName: 'Basic Cases',
        brandId: '901',
        brandName: 'Spigen',
        priceMin: 100,
        priceMax: 500,
        ratingMin: 4,
        bid: 6,
      },
      {
        type: 'ads_new_category_target',
        campaignId: '$pt',
        adGroupId: '$g',
        categoryId: '777',
        priceMax: 300,
        bid: 4,
      },
      { type: 'ads_campaign', campaignId: '10', portfolioId: '61' },
    ],
  });
  expect(set.items.map((i) => i.label)).toEqual([
    'New manual campaign “Manu | Samsung A36 | PT”, daily budget 800.00 USD, in portfolio “TOP 100 / Exact”',
    'New ad group “Clear”, default bid 5.00 USD',
    'Target category “Basic Cases” (brand “Spigen”, price 100–500 USD, rating over 4★), bid 6.00 USD',
    'Target category 777 (price under 300 USD), bid 4.00 USD',
    'Campaign “Manu | Samsung A36 | KW”: portfolio none → “TOP 100 / Exact”',
  ]);
  const done = await applyChangeSet(env, set.id);
  expect(done.status).toBe('applied');
  const newCampaign = calls.find((c) => c.method === 'POST' && c.url === ADS + '/sp/campaigns')!;
  expect((newCampaign.body!.campaigns as Record<string, unknown>[])[0]).toMatchObject({
    portfolioId: '61',
  });
  const targets = calls.find((c) => c.method === 'POST' && c.url === ADS + '/sp/targets')!;
  expect(targets.body!.targetingClauses).toEqual([
    {
      campaignId: '100',
      adGroupId: '200',
      state: 'ENABLED',
      expressionType: 'MANUAL',
      expression: [
        { type: 'ASIN_CATEGORY_SAME_AS', value: '777' },
        { type: 'ASIN_BRAND_SAME_AS', value: '901' },
        { type: 'ASIN_PRICE_BETWEEN', value: '100-500' },
        { type: 'ASIN_REVIEW_RATING_GREATER_THAN', value: '4' },
      ],
      bid: 6,
    },
    {
      campaignId: '100',
      adGroupId: '200',
      state: 'ENABLED',
      expressionType: 'MANUAL',
      expression: [
        { type: 'ASIN_CATEGORY_SAME_AS', value: '777' },
        { type: 'ASIN_PRICE_LESS_THAN', value: '300' },
      ],
      bid: 4,
    },
  ]);
  expect(campaign.portfolioId).toBe('61');
  await expect(
    proposeChanges(env, {
      accountId: 'acct_ads',
      title: 'Bad range',
      reason: 'why',
      items: [
        {
          type: 'ads_new_category_target',
          campaignId: '10',
          adGroupId: '20',
          categoryId: '777',
          priceMin: 500,
          priceMax: 100,
          bid: 4,
        },
      ],
    }),
  ).rejects.toMatchObject({ code: 'invalid_input' });
});
it('moves a campaign between portfolios, and moves it back on undo', async () => {
  campaign.portfolioId = '62';
  const set = await proposeChanges(env, {
    accountId: 'acct_ads',
    title: 'Tidy portfolios',
    reason: 'Exact campaigns live in TOP 100',
    items: [{ type: 'ads_campaign', campaignId: '10', portfolioId: '61' }],
  });
  expect(set.items[0]!.label).toBe(
    'Campaign “Manu | Samsung A36 | KW”: portfolio “Old models” → “TOP 100 / Exact”',
  );
  expect((await applyChangeSet(env, set.id)).status).toBe('applied');
  const put = calls.find((c) => c.method === 'PUT')!;
  expect(put.body).toEqual({ campaigns: [{ campaignId: '10', portfolioId: '61' }] });
  const undo = await proposeUndo(env, set.id);
  expect(undo.items[0]!.label).toBe(
    'Campaign “Manu | Samsung A36 | KW”: portfolio “TOP 100 / Exact” → “Old models”',
  );
});
it('gives Claude the lookups as read-only tools', async () => {
  const response = await SELF.fetch('https://sellerinfra.test/mcp', {
    method: 'POST',
    headers: {
      authorization: 'Bearer test-access-key',
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
  });
  const { result } = (await response.json()) as {
    result: { tools: { name: string; annotations?: { readOnlyHint?: boolean } }[] };
  };
  for (const name of [
    'ads_list_campaigns',
    'ads_get_campaign',
    'ads_list_portfolios',
    'ads_find_categories',
    'ads_category_brands',
  ])
    expect(result.tools.find((t) => t.name === name)?.annotations?.readOnlyHint).toBe(true);
});
