import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SELF, env as bindings } from 'cloudflare:test';
import { withCloudflareDefaults } from '../../src/platform/cloudflare';
import type { Env } from '../../src/types';
import { insertAccount, resetDB } from '../helpers';
import { run } from '../../src/db/client';
import {
  proposeChanges,
  applyChangeSet,
  proposeUndo,
  discardChangeSet,
  saveChangeSettings,
} from '../../src/changes';
const env = withCloudflareDefaults(bindings);
const ADS = 'https://advertising-api.amazon.com';
const SPAPI = 'https://sellingpartnerapi-na.amazon.com';
type Call = { method: string; url: string; body: Record<string, unknown> | null };
let calls: Call[];
// A small stand-in for Amazon: keywords and campaigns that can be listed, created and updated.
let keywords: Record<
  string,
  { keywordId: string; state: string; bid: number; keywordText: string; matchType: string }
>;
let failNextKeywordIndex: number | null;
let listing: { price: number; title: string; main?: string };
// A PNG header with a size, as an image host would send it.
const pngOf = (w: number, h: number) => {
  const b = new Uint8Array(24);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  new DataView(b.buffer).setUint32(16, w);
  new DataView(b.buffer).setUint32(20, h);
  return b;
};
function fakeAmazon() {
  vi.stubGlobal('fetch', async (target: RequestInfo | URL, init?: RequestInit) => {
    const url = String(target),
      method = init?.method ?? 'GET',
      body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
    calls.push({ method, url, body });
    if (url === 'https://i.imgur.com/Big1234.jpg')
      return new Response(pngOf(2000, 2000), { headers: { 'content-type': 'image/png' } });
    if (url === 'https://m.media-amazon.com/images/I/old.jpg')
      return new Response(pngOf(1500, 1500), { headers: { 'content-type': 'image/jpeg' } });
    if (url === 'https://i.imgur.com/Tiny123.jpg')
      return new Response(pngOf(300, 300), { headers: { 'content-type': 'image/png' } });
    if (url === 'https://i.imgur.com/Page123.jpg')
      return new Response('<html></html>', { headers: { 'content-type': 'text/html' } });
    if (url === ADS + '/sp/keywords/list') {
      const ids = (body!.keywordIdFilter as { include: string[] }).include;
      return Response.json({
        keywords: ids.filter((id) => keywords[id]).map((id) => keywords[id]),
      });
    }
    if (url === ADS + '/sp/keywords' && method === 'PUT') {
      const rows = body!.keywords as { keywordId: string; bid?: number; state?: string }[];
      const success: unknown[] = [],
        error: unknown[] = [];
      rows.forEach((r, index) => {
        if (index === failNextKeywordIndex)
          return error.push({
            index,
            errors: [
              {
                errorType: 'bidError',
                errorValue: { bidError: { message: 'Bid is below the minimum.' } },
              },
            ],
          });
        Object.assign(keywords[r.keywordId]!, r);
        success.push({ index, keywordId: r.keywordId });
      });
      return Response.json({ keywords: { success, error } }, { status: 207 });
    }
    if (url === ADS + '/sp/campaigns' && method === 'POST')
      return Response.json(
        { campaigns: { success: [{ index: 0, campaignId: '900' }], error: [] } },
        { status: 207 },
      );
    if (url === ADS + '/sp/adGroups' && method === 'POST')
      return Response.json(
        { adGroups: { success: [{ index: 0, adGroupId: '901' }], error: [] } },
        { status: 207 },
      );
    if (url === ADS + '/sp/keywords' && method === 'POST') {
      const rows = body!.keywords as { keywordText: string; matchType: string; bid: number }[];
      rows.forEach((r, index) => {
        const id = String(950 + index);
        keywords[id] = {
          keywordId: id,
          state: 'ENABLED',
          bid: r.bid,
          keywordText: r.keywordText,
          matchType: r.matchType,
        };
      });
      return Response.json(
        {
          keywords: {
            success: rows.map((_, index) => ({ index, keywordId: String(950 + index) })),
            error: [],
          },
        },
        { status: 207 },
      );
    }
    if (url === ADS + '/sp/adGroups/list')
      return Response.json({
        adGroups: [{ adGroupId: '901', state: 'ENABLED', name: 'Exact', defaultBid: 1 }],
      });
    if (url === ADS + '/sp/campaigns/list')
      return Response.json({
        campaigns: [
          { campaignId: '900', state: 'ENABLED', name: 'Launch', budget: { budget: 50 } },
        ],
      });
    if (url.startsWith(SPAPI + '/listings/2021-08-01/items/seller_1/SKU-1') && method === 'GET')
      return Response.json({
        sku: 'SKU-1',
        summaries: [{ productType: 'HEADPHONES', itemName: listing.title }],
        attributes: {
          item_name: [{ value: listing.title, language_tag: 'en_US' }],
          ...(listing.main
            ? { main_product_image_locator: [{ media_location: listing.main }] }
            : {}),
        },
        offers: [
          { offerType: 'B2C', price: { amount: String(listing.price), currencyCode: 'USD' } },
        ],
        fulfillmentAvailability: [{ fulfillmentChannelCode: 'DEFAULT', quantity: 7 }],
      });
    if (url.startsWith(SPAPI + '/listings/2021-08-01/items/seller_1/SKU-1') && method === 'PATCH') {
      const preview = url.includes('mode=VALIDATION_PREVIEW');
      const image = (
        body!.patches as { path: string; value: { media_location?: string }[] }[]
      ).find((x) => x.path === '/attributes/main_product_image_locator');
      if (!preview && image) listing.main = image.value[0]!.media_location;
      else if (!preview)
        listing.price = (
          body!.patches as {
            value: { our_price: { schedule: { value_with_tax: number }[] }[] }[];
          }[]
        )[0]!.value[0]!.our_price[0]!.schedule[0]!.value_with_tax;
      return Response.json({
        sku: 'SKU-1',
        status: preview ? 'VALID' : 'ACCEPTED',
        submissionId: 'sub_1',
        issues: [],
      });
    }
    throw new Error('Unexpected Amazon call ' + method + ' ' + url);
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
    maxPriceChangePct: 20,
  });
  await insertAccount(env, 'acct_ads', 'ads');
  await insertAccount(env, 'seller_1', 'seller');
  for (const id of ['acct_ads', 'seller_1'])
    await env.TOKENS.put(
      `access:${id}:1`,
      JSON.stringify({ token: 'tok', clientId: 'client', expiresAt: Date.now() + 3600000 }),
    );
  calls = [];
  failNextKeywordIndex = null;
  keywords = {
    '11': {
      keywordId: '11',
      state: 'ENABLED',
      bid: 1,
      keywordText: 'phone case',
      matchType: 'EXACT',
    },
    '12': {
      keywordId: '12',
      state: 'ENABLED',
      bid: 2,
      keywordText: 'iphone cover',
      matchType: 'PHRASE',
    },
  };
  listing = { price: 20, title: 'Old title' };
  fakeAmazon();
});
afterEach(() => vi.unstubAllGlobals());
const bids = (items: { keywordId: string; bid: number }[]) => ({
  accountId: 'acct_ads',
  title: 'Trim bids',
  reason: 'ACoS above target',
  items: items.map((i) => ({ type: 'ads_keyword', ...i })),
});
it('proposes with live values, sends nothing to Amazon, and enforces the limits', async () => {
  const set = await proposeChanges(env, bids([{ keywordId: '11', bid: 1.2 }]));
  expect(set.status).toBe('proposed');
  expect(set.items[0]!.label).toBe('Keyword “phone case” (exact): bid 1.00 USD → 1.20 USD');
  expect(calls.every((c) => c.url.endsWith('/list'))).toBe(true);
  await expect(proposeChanges(env, bids([{ keywordId: '11', bid: 3 }]))).rejects.toMatchObject({
    code: 'over_limit',
  });
  await expect(proposeChanges(env, bids([{ keywordId: '99', bid: 1 }]))).rejects.toMatchObject({
    code: 'not_found',
  });
  await expect(
    proposeChanges(env, {
      accountId: 'seller_1',
      title: 'x bids',
      reason: 'why',
      items: [{ type: 'ads_keyword', keywordId: '11', bid: 1 }],
    }),
  ).rejects.toMatchObject({ code: 'wrong_account' });
  expect((await discardChangeSet(env, set.id)).status).toBe('discarded');
  await expect(applyChangeSet(env, set.id)).rejects.toMatchObject({ code: 'not_proposed' });
});
it('records each result, so a partial failure is never reported as done', async () => {
  const set = await proposeChanges(
    env,
    bids([
      { keywordId: '11', bid: 1.2 },
      { keywordId: '12', bid: 2.4 },
    ]),
  );
  failNextKeywordIndex = 1;
  const done = await applyChangeSet(env, set.id);
  expect(done.status).toBe('partly_applied');
  expect(done.counts).toMatchObject({ total: 2, done: 1, failed: 1 });
  expect(done.items[1]!.result).toMatchObject({ ok: false, message: 'Bid is below the minimum.' });
  expect(keywords['11']!.bid).toBe(1.2);
  await expect(applyChangeSet(env, set.id)).rejects.toMatchObject({ code: 'not_proposed' });
});
it('applies only the changes the user kept, and records the rest as discarded', async () => {
  const set = await proposeChanges(
    env,
    bids([
      { keywordId: '11', bid: 1.2 },
      { keywordId: '12', bid: 2.4 },
    ]),
  );
  for (const bad of [[], [2], [0, 0], [-1], ['0']])
    await expect(applyChangeSet(env, set.id, 'setup page', bad)).rejects.toMatchObject({
      code: 'invalid_input',
    });
  const done = await applyChangeSet(env, set.id, 'setup page', [1]);
  expect(done.status).toBe('applied');
  expect(done.counts).toMatchObject({ total: 2, done: 1, failed: 0, skipped: 0, discarded: 1 });
  expect(done.items[0]!.result).toMatchObject({ ok: false, discarded: true });
  expect(keywords['11']!.bid).toBe(1);
  expect(keywords['12']!.bid).toBe(2.4);
  // A discarded edit is never read again or sent.
  const sent = calls.filter((c) => c.method === 'PUT');
  expect(sent).toHaveLength(1);
  expect((sent[0]!.body!.keywords as { keywordId: string }[]).map((k) => k.keywordId)).toEqual([
    '12',
  ]);
  // Undo only puts back what was applied.
  const undo = await proposeUndo(env, set.id);
  expect(undo.items.map((i) => i.label)).toEqual([expect.stringContaining('iphone cover')]);
});
it('skips what depends on a new campaign the user discarded', async () => {
  const set = await proposeChanges(env, {
    accountId: 'acct_ads',
    title: 'Launch',
    reason: 'Harvested terms',
    items: [
      {
        type: 'ads_new_campaign',
        key: 'c',
        name: 'Launch',
        targetingType: 'MANUAL',
        dailyBudget: 50,
      },
      { type: 'ads_new_ad_group', key: 'g', campaignId: '$c', name: 'Exact', defaultBid: 1 },
      { type: 'ads_keyword', keywordId: '12', state: 'PAUSED' },
    ],
  });
  const done = await applyChangeSet(env, set.id, 'setup page', [1, 2]);
  expect(done.status).toBe('partly_applied');
  expect(done.items.map((i) => i.result)).toMatchObject([
    { discarded: true },
    { ok: false, skipped: true },
    { ok: true },
  ]);
  expect(calls.some((c) => c.method === 'POST' && !c.url.endsWith('/list'))).toBe(false);
});
it('skips anything changed on Amazon since the proposal', async () => {
  const set = await proposeChanges(env, bids([{ keywordId: '11', bid: 1.2 }]));
  keywords['11']!.bid = 1.4;
  const done = await applyChangeSet(env, set.id);
  expect(done.status).toBe('failed');
  expect(done.items[0]!.result).toMatchObject({ ok: false, skipped: true });
  expect(keywords['11']!.bid).toBe(1.4);
});
it('builds a campaign in one set by passing new ids along, and undoes by pausing and restoring', async () => {
  const set = await proposeChanges(env, {
    accountId: 'acct_ads',
    title: 'Launch exact campaign',
    reason: 'Harvested terms',
    items: [
      {
        type: 'ads_new_campaign',
        key: 'c',
        name: 'Launch',
        targetingType: 'MANUAL',
        dailyBudget: 50,
      },
      { type: 'ads_new_ad_group', key: 'g', campaignId: '$c', name: 'Exact', defaultBid: 1 },
      {
        type: 'ads_new_keyword',
        campaignId: '$c',
        adGroupId: '$g',
        keywordText: 'phone case',
        matchType: 'EXACT',
        bid: 1.1,
      },
      { type: 'ads_keyword', keywordId: '12', state: 'PAUSED' },
    ],
  });
  const done = await applyChangeSet(env, set.id);
  expect(done.status).toBe('applied');
  const created = calls.find((c) => c.method === 'POST' && c.url === ADS + '/sp/keywords')!;
  expect((created.body!.keywords as Record<string, unknown>[])[0]).toMatchObject({
    campaignId: '900',
    adGroupId: '901',
    bid: 1.1,
  });
  expect(keywords['12']!.state).toBe('PAUSED');
  const undo = await proposeUndo(env, set.id);
  expect(undo.undoOf).toBe(set.id);
  expect(undo.items.map((i) => i.label)).toEqual(
    expect.arrayContaining([
      expect.stringContaining('Campaign “Launch”: status ENABLED → PAUSED'),
      expect.stringContaining('iphone cover'),
    ]),
  );
});
it('validates listing changes with Amazon before proposing, then applies them', async () => {
  const set = await proposeChanges(env, {
    accountId: 'seller_1',
    title: 'Price test',
    reason: 'Match competitor',
    items: [{ type: 'listing_price', sku: 'SKU-1', price: 18 }],
  });
  expect(set.items[0]!.label).toBe('Listing SKU-1: price 20.00 USD → 18.00 USD');
  expect(calls.some((c) => c.method === 'PATCH' && c.url.includes('mode=VALIDATION_PREVIEW'))).toBe(
    true,
  );
  expect(listing.price).toBe(20);
  const done = await applyChangeSet(env, set.id);
  expect(done.status).toBe('applied');
  expect(listing.price).toBe(18);
  const patch = calls.filter((c) => c.method === 'PATCH').at(-1)!;
  expect(patch.body).toMatchObject({
    productType: 'HEADPHONES',
    patches: [
      {
        op: 'merge',
        path: '/attributes/purchasable_offer',
        value: [{ currency: 'USD', our_price: [{ schedule: [{ value_with_tax: 18 }] }] }],
      },
    ],
  });
  await expect(
    proposeChanges(env, {
      accountId: 'seller_1',
      title: 'Big cut',
      reason: 'why',
      items: [{ type: 'listing_price', sku: 'SKU-1', price: 10 }],
    }),
  ).rejects.toMatchObject({ code: 'over_limit' });
});
it('checks image links, sends the direct link to Amazon, and undoes to the old image', async () => {
  listing.main = 'https://m.media-amazon.com/images/I/old.jpg';
  const set = await proposeChanges(env, {
    accountId: 'seller_1',
    title: 'New main image',
    reason: 'White background',
    items: [
      { type: 'listing_image', sku: 'SKU-1', slot: 'main', url: 'https://imgur.com/Big1234' },
    ],
  });
  expect(set.items[0]!.label).toBe(
    'Listing SKU-1: replace main image → https://i.imgur.com/Big1234.jpg (2000×2000 px)',
  );
  expect(listing.main).toBe('https://m.media-amazon.com/images/I/old.jpg');
  const done = await applyChangeSet(env, set.id);
  expect(done.status).toBe('applied');
  expect(listing.main).toBe('https://i.imgur.com/Big1234.jpg');
  const patch = calls.filter((c) => c.method === 'PATCH').at(-1)!;
  expect(patch.body).toMatchObject({
    patches: [
      {
        op: 'replace',
        path: '/attributes/main_product_image_locator',
        value: [{ media_location: 'https://i.imgur.com/Big1234.jpg' }],
      },
    ],
  });
  const undo = await proposeUndo(env, set.id);
  expect(undo.items[0]!.label).toBe(
    'Listing SKU-1: replace main image → https://m.media-amazon.com/images/I/old.jpg (1500×1500 px)',
  );
  for (const [url, why] of [
    ['https://imgur.com/Tiny123', 'at least 500 px'],
    ['https://imgur.com/Page123', 'web page'],
    ['https://drive.google.com/file/d/abc/view', 'Imgur or Dropbox'],
  ])
    await expect(
      proposeChanges(env, {
        accountId: 'seller_1',
        title: 'Bad image',
        reason: 'why',
        items: [{ type: 'listing_image', sku: 'SKU-1', slot: 'main', url }],
      }),
    ).rejects.toThrow(why);
});
it('lets the setup page approve, but Claude only with chat approval switched on', async () => {
  const set = await proposeChanges(env, bids([{ keywordId: '11', bid: 1.1 }]));
  const minted = await SELF.fetch('https://sellerinfra.test/api/signin-link', {
    method: 'POST',
    headers: { authorization: 'Bearer worker-test' },
  });
  const { url } = (await minted.json()) as { url: string };
  const cookie = (await SELF.fetch(url, { redirect: 'manual' })).headers
    .get('set-cookie')!
    .split(';')[0]!;
  const page = (path: string, method = 'GET') =>
    SELF.fetch('https://sellerinfra.test/ui/api' + path, {
      method,
      headers: { cookie, 'x-sellerinfra': '1' },
    });
  const listed = await (await page('/changes')).json();
  expect((listed as { id: string }[])[0]!.id).toBe(set.id);
  const approved = await page(`/changes/${set.id}/approve`, 'POST');
  expect(await approved.json()).toMatchObject({ status: 'applied' });
  expect(keywords['11']!.bid).toBe(1.1);
  const pair = await proposeChanges(
    env,
    bids([
      { keywordId: '11', bid: 1.3 },
      { keywordId: '12', bid: 2.2 },
    ]),
  );
  const picked = await SELF.fetch(`https://sellerinfra.test/ui/api/changes/${pair.id}/approve`, {
    method: 'POST',
    headers: { cookie, 'x-sellerinfra': '1', 'content-type': 'application/json' },
    body: JSON.stringify({ items: [0] }),
  });
  expect(await picked.json()).toMatchObject({
    status: 'applied',
    counts: { done: 1, discarded: 1 },
  });
  expect(keywords['11']!.bid).toBe(1.3);
  expect(keywords['12']!.bid).toBe(2);
  const second = await proposeChanges(env, bids([{ keywordId: '12', bid: 2.2 }]));
  const claudeApplies = async () => {
    const response = await SELF.fetch('https://sellerinfra.test/mcp', {
      method: 'POST',
      headers: {
        authorization: 'Bearer test-access-key',
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'apply_changes', arguments: { id: second.id } },
      }),
    });
    return (await response.json()) as {
      result: { isError?: boolean; content: { text: string }[] };
    };
  };
  const refused = await claudeApplies();
  expect(refused.result.isError).toBe(true);
  expect(refused.result.content[0]!.text).toContain('approve_on_page');
  expect(keywords['12']!.bid).toBe(2);
  await saveChangeSettings(env, { chatApproval: true });
  const allowed = await claudeApplies();
  expect(JSON.parse(allowed.result.content[0]!.text)).toMatchObject({ status: 'applied' });
  expect(keywords['12']!.bid).toBe(2.2);
});
it('keeps an audit file per set in changes/, and leaves memory only a pointer', async () => {
  const audit = async () => {
    const listed = await env.RAW.list({ prefix: 'changes/acct_ads/' });
    return Promise.all(
      listed.objects.map(async (o) => ({
        key: o.key,
        record: (await (await env.RAW.get(o.key))!.json()) as {
          id: string;
          title: string;
          undoOf: string | null;
          events: { event: string; via: string; status?: string; undoSetId?: string }[];
        },
      })),
    );
  };
  const set = await proposeChanges(env, bids([{ keywordId: '11', bid: 1.2 }]));
  await applyChangeSet(env, set.id, 'setup page');
  let files = (await audit()).filter((f) => f.record.id === set.id);
  expect(files).toHaveLength(1);
  expect(files[0]!.key).toMatch(
    new RegExp(`^changes/acct_ads/\\d{4}-\\d{2}-\\d{2}/${set.id}\\.json$`),
  );
  expect(files[0]!.record).toMatchObject({ id: set.id, title: 'Trim bids' });
  expect(files[0]!.record.events.map((e) => [e.event, e.via, e.status])).toEqual([
    ['proposed', 'claude', undefined],
    ['applied', 'setup page', 'applied'],
  ]);
  const logs = await env.RAW.list({ prefix: 'memory/acct_ads/log/' });
  const log = await (await env.RAW.get(logs.objects[0]!.key))!.text();
  expect(log).toContain(`Bulk change applied on Amazon. Audit: ${files[0]!.key}`);
  expect(log).not.toContain('phone case');
  const undo = await proposeUndo(env, set.id);
  const unwanted = await proposeChanges(env, bids([{ keywordId: '12', bid: 2.2 }]));
  await discardChangeSet(env, unwanted.id, 'setup page');
  files = await audit();
  const byId = (id: string) => files.find((f) => f.record.id === id)!.record;
  expect(byId(set.id).events.at(-1)).toMatchObject({ event: 'undo_proposed', undoSetId: undo.id });
  expect(byId(undo.id)).toMatchObject({ undoOf: set.id });
  expect(byId(unwanted.id).events.map((e) => e.event)).toEqual(['proposed', 'discarded']);
  expect((await env.RAW.get(logs.objects[0]!.key))!.size).toBe(log.length);
});
