import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { env as bindings } from 'cloudflare:test';
import type { Run } from '../../src/types';
import { withCloudflareDefaults } from '../../src/platform/cloudflare';
import { insertAccount, resetDB, sampleAccount, samplePlan } from '../helpers';
import { run } from '../../src/db/client';
import { encrypt } from '../../src/auth/crypto';
import { getJob } from '../../src/registry';
import { catalogRow } from '../../src/registry/sp/sp_catalog_items';
import { freezeInputs } from '../../src/workflows/service';
import { catalogItems } from '../../src/amazon/sp-catalog';
import { callouts, buildPrompt, imageType } from '../../src/studio/types';
import {
  createStudioRun,
  getStudioProduct,
  listStudioProducts,
  makeStudioOption,
  saveStudioOption,
  studioImage,
  studioSetup,
} from '../../src/studio/service';
const env = withCloudflareDefaults(bindings);
const SELLER = 'seller_studio';
const IMG = (f: string) => 'https://m.media-amazon.com/images/I/' + f;
// One catalog item as the Catalog Items API sends it: several sizes per image slot.
const item = (asin: string, parent: string | null, color: string, slots = ['MAIN', 'PT01']) => ({
  asin,
  summaries: [
    {
      marketplaceId: 'ATVPDKIKX0DER',
      itemName: `Acme Case ${color} | Shockproof Corners | Slim Fit`,
      brand: 'Acme',
      color,
    },
  ],
  images: [
    {
      marketplaceId: 'ATVPDKIKX0DER',
      images: slots.flatMap((variant) => [
        { variant, link: IMG(`${asin}-${variant}-small.jpg`), width: 75, height: 75 },
        { variant, link: IMG(`${asin}-${variant}.jpg`), width: 1500, height: 1500 },
      ]),
    },
  ],
  relationships: parent
    ? [
        {
          marketplaceId: 'ATVPDKIKX0DER',
          relationships: [{ type: 'VARIATION', parentAsins: [parent] }],
        },
      ]
    : [{ marketplaceId: 'ATVPDKIKX0DER', relationships: [] }],
});
async function addCatalog(raw: ReturnType<typeof item>) {
  const row = catalogRow(raw as never, 'ATVPDKIKX0DER');
  await run(
    env.DB,
    `INSERT INTO sp_catalog_items(account_id,asin,marketplace_id,title,brand,color,size,parent_asin,child_count,main_image,images,_row_hash,_loaded_at,_partition_key,_source_generation)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,'h',?,?,1)`,
    [
      SELLER,
      row.asin,
      row.marketplace_id,
      row.title,
      row.brand,
      row.color,
      row.size ?? null,
      row.parent_asin,
      row.child_count,
      row.main_image,
      JSON.stringify(row.images),
      new Date().toISOString(),
      JSON.stringify([row.asin, row.marketplace_id]),
    ],
  );
}
async function connect(provider: 'gemini' | 'openai', secret: Record<string, string>) {
  await run(
    env.DB,
    "INSERT OR REPLACE INTO control_integrations(provider,secret_enc,hint,updated_at) VALUES(?,?,'test',?)",
    [provider, await encrypt(JSON.stringify(secret), env.TOKEN_ENC_KEY), new Date().toISOString()],
  );
}
beforeEach(async () => {
  await resetDB(env);
  await insertAccount(env, SELLER, 'seller');
  await env.TOKENS.put(
    `access:${SELLER}:1`,
    JSON.stringify({ token: 'tok', clientId: 'client', expiresAt: Date.now() + 3600000 }),
  );
  await addCatalog(item('B0CHILD001', 'B0PARENT01', 'Black', ['MAIN', 'PT01', 'PT02']));
  await addCatalog(item('B0CHILD002', 'B0PARENT01', 'Clear'));
  await addCatalog(item('B0SINGLE01', null, 'Blue', ['MAIN']));
});
afterEach(() => vi.unstubAllGlobals());

it('keeps the largest copy of each image slot, MAIN first, and the variation parent', () => {
  const row = catalogRow(
    item('B0CHILD001', 'B0PARENT01', 'Black', ['PT01', 'MAIN']) as never,
    'ATVPDKIKX0DER',
  );
  expect(row).toMatchObject({
    asin: 'B0CHILD001',
    parent_asin: 'B0PARENT01',
    brand: 'Acme',
    color: 'Black',
    main_image: IMG('B0CHILD001-MAIN.jpg'),
  });
  expect((row.images as { variant: string }[]).map((x) => x.variant)).toEqual(['MAIN', 'PT01']);
  // The job contract maps it with its key columns filled.
  const mapped = getJob('sp_catalog_items').map(
    item('B0SINGLE01', null, 'Blue') as never,
    { ...sampleAccount, id: SELLER },
    samplePlan,
    { id: 'catalog_0', options: { marketplace: 'ATVPDKIKX0DER' } },
    0,
  );
  expect(mapped).toMatchObject({
    asin: 'B0SINGLE01',
    marketplace_id: 'ATVPDKIKX0DER',
    parent_asin: null,
  });
});

it('asks the catalog for 20 listed ASINs at a time, skipping ones fetched this week', async () => {
  for (let i = 0; i < 25; i++)
    await run(
      env.DB,
      `INSERT INTO sp_listings(account_id,seller_sku,asin1,_row_hash,_loaded_at,_partition_key,_source_generation)
       VALUES(?,?,?,'h',?,'current',1)`,
      [SELLER, 'SKU' + i, 'B0LIST' + String(i).padStart(4, '0'), new Date().toISOString()],
    );
  await run(
    env.DB,
    `INSERT INTO control_partitions(account_id,job,partition_key,status,source_captured_at) VALUES(?,?,?,'published',?)`,
    [
      SELLER,
      'sp_catalog_items',
      JSON.stringify(['B0LIST0000', 'ATVPDKIKX0DER']),
      new Date().toISOString(),
    ],
  );
  const a = { ...sampleAccount, id: SELLER, kind: 'seller' as const };
  const r = {
    root_run_id: 'root_catalog',
    plan: { ...samplePlan, asOf: new Date().toISOString() },
  } as Run;
  const key = await freezeInputs(env, r, a, getJob('sp_catalog_items'));
  const inputs = (await (await env.RAW.get(key))!.json()) as {
    parts: { asins: string[]; options: { marketplace: string } }[];
    inputKeys: string[];
  };
  expect(inputs.parts.map((p) => p.asins.length)).toEqual([20, 4]);
  expect(inputs.parts[0]!.options.marketplace).toBe('ATVPDKIKX0DER');
  expect(inputs.inputKeys).not.toContain(JSON.stringify(['B0LIST0000', 'ATVPDKIKX0DER']));
  expect(inputs.inputKeys).toContain(JSON.stringify(['B0LIST0001', 'ATVPDKIKX0DER']));
});

it('calls the Catalog Items API with images, summaries and relationships', async () => {
  const seen: Request[] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    seen.push(new Request(url, init));
    return Response.json({ items: [] });
  });
  const a = { ...sampleAccount, id: SELLER, kind: 'seller' as const };
  await catalogItems(env, a, null as unknown as Run, {
    id: 'catalog_0',
    asins: ['B0CHILD001', 'B0CHILD002'],
    options: { marketplace: 'ATVPDKIKX0DER' },
  });
  const u = new URL(seen[0]!.url);
  expect(u.pathname).toBe('/catalog/2022-04-01/items');
  expect(u.searchParams.get('identifiers')).toBe('B0CHILD001,B0CHILD002');
  expect(u.searchParams.get('identifiersType')).toBe('ASIN');
  expect(u.searchParams.get('includedData')).toBe('summaries,images,relationships');
  expect(seen[0]!.headers.get('x-amz-access-token')).toBe('tok');
  await expect(
    catalogItems(env, a, null as unknown as Run, { id: 'x', asins: [] }),
  ).rejects.toMatchObject({ code: 'invalid_part' });
});

it('lists one tile per parent and filters, searches and opens a family', async () => {
  const list = await listStudioProducts(env, { accountId: SELLER });
  expect(list.catalogSynced).toBe(true);
  expect(list.products.map((p) => [p.parent, p.variations])).toEqual(
    expect.arrayContaining([
      ['B0PARENT01', 2],
      ['B0SINGLE01', 1],
    ]),
  );
  expect(list.total).toBe(2);
  expect(
    (await listStudioProducts(env, { accountId: SELLER, filter: 'variations' })).products,
  ).toHaveLength(1);
  expect(
    (await listStudioProducts(env, { accountId: SELLER, q: 'SINGLE' })).products[0]!.parent,
  ).toBe('B0SINGLE01');
  // Searching a variation that is not on the tile still finds its family, and says which one.
  const byChild = await listStudioProducts(env, { accountId: SELLER, q: 'B0CHILD002' });
  expect(byChild.products).toMatchObject([
    { parent: 'B0PARENT01', asin: 'B0CHILD001', matched: 'B0CHILD002' },
  ]);
  const byTile = await listStudioProducts(env, { accountId: SELLER, q: 'B0CHILD001' });
  expect(byTile.products).toMatchObject([{ parent: 'B0PARENT01', matched: null }]);
  expect((await listStudioProducts(env, { accountId: SELLER, q: 'Clear' })).total).toBe(1);
  const fam = await getStudioProduct(env, SELLER, 'B0PARENT01');
  expect(fam.parent).toBe('B0PARENT01');
  expect(fam.variations.map((v) => v.asin).sort()).toEqual(['B0CHILD001', 'B0CHILD002']);
  expect(fam.variations[0]!.callouts).toEqual(['Shockproof Corners', 'Slim Fit']);
  // A child's own ASIN opens the same family.
  expect((await getStudioProduct(env, SELLER, 'B0CHILD002')).parent).toBe('B0PARENT01');
  await expect(listStudioProducts(env, { accountId: sampleAccount.id })).rejects.toBeTruthy();
});

it('builds briefs that keep the product as photographed and only use the title’s claims', () => {
  expect(callouts('Case for iPhone 15 | Shockproof | Slim Fit, Wireless Charging')).toEqual([
    'Shockproof',
    'Slim Fit',
    'Wireless Charging',
  ]);
  const p = buildPrompt(imageType('infographic')!, 'Case | Shockproof | Slim Fit', 'blue tones', 1);
  expect(p).toContain('Keep the product exactly as it appears');
  expect(p).toContain('“Shockproof”; “Slim Fit”');
  expect(p).toContain('Extra direction from the seller: blue tones');
  expect(buildPrompt(imageType('main')!, null, '', 0)).toContain('pure white background');
});

it('refuses a run without a connected image service or with a photo that is not the product’s', async () => {
  const base = {
    accountId: SELLER,
    asin: 'B0CHILD001',
    type: 'lifestyle',
    source: IMG('B0CHILD001-MAIN.jpg'),
    provider: 'gemini',
  };
  await expect(createStudioRun(env, base)).rejects.toMatchObject({ code: 'not_connected' });
  await connect('gemini', { key: 'g-key' });
  await expect(
    createStudioRun(env, { ...base, source: 'https://evil.example/x.jpg' }),
  ).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(
    createStudioRun(env, { ...base, source: IMG('B0CHILD002-MAIN.jpg') }),
  ).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(createStudioRun(env, { ...base, type: 'nope' })).rejects.toMatchObject({
    code: 'invalid_input',
  });
  expect((await studioSetup(env)).providers).toEqual([{ id: 'gemini', name: 'Google Gemini' }]);
});

it('makes each option once with Gemini, stores it, and lets the user save and download it', async () => {
  await connect('gemini', { key: 'g-key', model: 'test-image-model' });
  const calls: { url: string; body: any }[] = [];
  vi.stubGlobal('fetch', async (url: string | URL, init?: RequestInit) => {
    const u = String(url);
    if (u.startsWith('https://m.media-amazon.com/'))
      return new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'image/jpeg' } });
    calls.push({ url: u, body: JSON.parse(String(init!.body)) });
    return Response.json({
      candidates: [
        { content: { parts: [{ inlineData: { mimeType: 'image/png', data: btoa('PNGDATA') } }] } },
      ],
    });
  });
  const created = await createStudioRun(env, {
    accountId: SELLER,
    asin: 'B0CHILD001',
    type: 'aplus_banner',
    source: IMG('B0CHILD001-PT01.jpg'),
    notes: 'beach',
    provider: 'gemini',
  });
  expect(created.options.map((o) => o.status)).toEqual([
    'pending',
    'pending',
    'pending',
    'pending',
  ]);
  const done = await makeStudioOption(env, created.id, 2);
  expect(done.options[2]).toMatchObject({
    status: 'done',
    url: `/ui/api/studio/runs/${created.id}/options/2/image`,
  });
  expect(calls[0]!.url).toContain('/models/test-image-model:generateContent');
  expect(calls[0]!.body.generationConfig.imageConfig.aspectRatio).toBe('16:9');
  expect(calls[0]!.body.contents[0].parts[1].inline_data.data).toBe(btoa('\x01\x02\x03'));
  expect(calls[0]!.body.contents[0].parts[0].text).toContain('beach');
  // A second press of the same option does not spend another image.
  await makeStudioOption(env, created.id, 2);
  expect(calls).toHaveLength(1);
  const res = await studioImage(env, created.id, 2, true);
  expect(res.headers.get('content-type')).toBe('image/png');
  expect(res.headers.get('content-disposition')).toContain('B0CHILD001-aplus_banner-3.png');
  expect(await res.text()).toBe('PNGDATA');
  expect((await saveStudioOption(env, created.id, 2, { saved: true })).options[2]!.saved).toBe(
    true,
  );
  await expect(studioImage(env, created.id, 0, false)).rejects.toMatchObject({ code: 'not_found' });
  // History shows the run on the product.
  expect((await getStudioProduct(env, SELLER, 'B0PARENT01')).runs[0]!.id).toBe(created.id);
});

it('records a failed option with a plain reason and makes it again on retry, with OpenAI', async () => {
  await connect('openai', { key: 'sk-test' });
  let fail = true;
  const bodies: any[] = [];
  vi.stubGlobal('fetch', async (url: string | URL, init?: RequestInit) => {
    const u = String(url);
    if (u.startsWith('https://m.media-amazon.com/'))
      return new Response(new Uint8Array([9]), { headers: { 'content-type': 'image/jpeg' } });
    bodies.push(JSON.parse(String(init!.body)));
    if (fail) return Response.json({ error: { code: 'rate_limit' } }, { status: 429 });
    return Response.json({ data: [{ b64_json: btoa('JPEG') }] });
  });
  const created = await createStudioRun(env, {
    accountId: SELLER,
    asin: 'B0SINGLE01',
    type: 'main',
    source: IMG('B0SINGLE01-MAIN.jpg'),
    provider: 'openai',
  });
  const failed = await makeStudioOption(env, created.id, 0);
  expect(failed.options[0]).toMatchObject({ status: 'failed' });
  expect(failed.options[0]!.message).toContain('busy');
  fail = false;
  const ok = await makeStudioOption(env, created.id, 0);
  expect(ok.options[0]!.status).toBe('done');
  expect(bodies[0]).toMatchObject({ n: 1, size: '1024x1024', model: 'gpt-image-2.6-sunburst' });
  expect(bodies[0].images[0].image_url).toBe('data:image/jpeg;base64,' + btoa('\x09'));
  await expect(makeStudioOption(env, created.id, 7)).rejects.toMatchObject({ code: 'not_found' });
});
