import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SELF, env as bindings } from 'cloudflare:test';
import { withCloudflareDefaults } from '../../src/platform/cloudflare';
import type { Env } from '../../src/types';
import { insertAccount, resetDB, sampleAccount } from '../helpers';
import { run } from '../../src/db/client';
import { handleUI } from '../../src/ui/routes';
const env = withCloudflareDefaults(bindings);
const base = 'https://sellerinfra.test';
beforeEach(async () => {
  await resetDB(env);
});
afterEach(() => vi.unstubAllGlobals());
async function signedIn() {
  const minted = await SELF.fetch(base + '/api/signin-link', {
    method: 'POST',
    headers: { authorization: 'Bearer worker-test' },
  });
  expect(minted.status).toBe(201);
  const { url } = (await minted.json()) as { url: string };
  const used = await SELF.fetch(url, { redirect: 'manual' });
  expect(used.status).toBe(303);
  expect(used.headers.get('location')).toBe('/');
  const cookie = used.headers.get('set-cookie')!;
  expect(cookie).toMatch(/__Host-si_session=[^;]+; Path=\/; Secure; HttpOnly; SameSite=Lax/);
  const again = await SELF.fetch(url, { redirect: 'manual' });
  expect(again.headers.get('location')).toBe('/?signin=expired');
  return cookie.split(';')[0]!;
}
it('serves the page, signs in once per link, and keeps the API behind the session', async () => {
  const page = await SELF.fetch(base + '/');
  expect(page.status).toBe(200);
  expect(await page.text()).toContain('/ui/app.js');
  expect(page.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
  expect((await SELF.fetch(base + '/ui/app.js')).status).toBe(200);
  for (const logo of ['keepa.png', 'junglescout.svg'])
    expect((await SELF.fetch(base + '/ui/logos/' + logo)).status).toBe(200);
  expect((await SELF.fetch(base + '/ui/logos/other.svg')).status).toBe(404);
  expect((await SELF.fetch(base + '/ui/assets/inter-latin-wght-normal.woff2')).status).toBe(200);
  expect((await SELF.fetch(base + '/ui/api/trends')).status).toBe(401);
  expect((await SELF.fetch(base + '/ui/api/accounts')).status).toBe(401);
  expect((await SELF.fetch(base + '/ui/api/status')).status).toBe(401);
  const cookie = await signedIn();
  const accounts = await SELF.fetch(base + '/ui/api/accounts', { headers: { cookie } });
  expect(await accounts.json()).toEqual([]);
  expect((await SELF.fetch(base + '/ui/api/status', { headers: { cookie } })).status).toBe(404);
  const forged = await SELF.fetch(base + '/ui/api/connect', {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ provider: 'ads', country: 'IN' }),
  });
  expect(forged.status).toBe(403);
  const out = await SELF.fetch(base + '/ui/api/signout', {
    method: 'POST',
    headers: { cookie, 'x-sellerinfra': '1' },
  });
  expect(out.status).toBe(204);
  expect((await SELF.fetch(base + '/ui/api/status', { headers: { cookie } })).status).toBe(401);
});
it('shows accounts, data, and rendered memory files for a connected account', async () => {
  await insertAccount(env);
  await run(
    env.DB,
    "INSERT INTO control_pipeline_state(account_id,job,enabled,cursor_end,next_due_at) VALUES(?,'ads_sp_campaign',1,'2026-10-22','2099-01-01T00:00:00Z')",
    [sampleAccount.id],
  );
  await run(
    env.DB,
    "INSERT INTO control_partitions(account_id,job,partition_key,status,row_count) VALUES(?,'ads_sp_campaign','2026-10-20','published',40),(?,'ads_sp_campaign','2026-10-21','published',42)",
    [sampleAccount.id, sampleAccount.id],
  );
  await env.RAW.put(`memory/${sampleAccount.id}/profile.md`, '# Account profile\n');
  await env.RAW.put(
    `memory/${sampleAccount.id}/log/2026-10-22.md`,
    '# 2026-10-22\n\n## 07:40\nChecked.\n',
  );
  const cookie = await signedIn();
  const get = async (path: string) =>
    (await SELF.fetch(base + '/ui/api' + path, { headers: { cookie } })).json() as Promise<any>;
  expect(await get('/accounts')).toMatchObject([
    { id: sampleAccount.id, type: 'Advertising', status: 'ok' },
  ]);
  const data = await get('/data?accountId=' + sampleAccount.id);
  expect(data.reports).toMatchObject([
    {
      name: 'Sponsored Products campaigns',
      source: 'Advertising',
      state: 'ok',
      days: 2,
      through: '2026-10-21',
      rows: 82,
    },
  ]);
  expect(await get('/memory?accountId=' + sampleAccount.id)).toEqual({
    profile: true,
    account: false,
    days: ['2026-10-22.md'],
  });
  expect(await get(`/memory/file?accountId=${sampleAccount.id}&name=2026-10-22.md`)).toMatchObject({
    text: '# 2026-10-22\n\n## 07:40\nChecked.\n',
  });
  const bad = await SELF.fetch(
    `${base}/ui/api/memory/file?accountId=${sampleAccount.id}&name=../../secrets`,
    { headers: { cookie } },
  );
  expect(bad.status).toBe(404);
});
it('connects Amazon through Clair, keeps the one-time consent, and adds the chosen profiles', async () => {
  const cookie = await signedIn();
  let picked = 0;
  vi.stubGlobal('fetch', async (target: RequestInfo | URL, init?: RequestInit) => {
    const url = String(target);
    if (url === 'https://api.tryclair.com/api/v1/sellerinfra/connect') {
      expect((init!.headers as Record<string, string>).authorization).toBe(
        'Bearer si_' + 'k'.repeat(43),
      );
      return Response.json(
        {
          sessionId: '00000000-0000-4000-8000-000000000009',
          url: 'https://www.amazon.in/ap/oa?x=1',
        },
        { status: 201 },
      );
    }
    if (url.endsWith('/connect/00000000-0000-4000-8000-000000000009')) {
      picked++;
      return Response.json(
        picked === 1
          ? { status: 'pending' }
          : {
              status: 'done',
              provider: 'ads',
              country: 'IN',
              refreshToken: 'refresh-secret-token',
              profiles: [
                { profileId: 777, name: 'Acme IN', countryCode: 'IN', currencyCode: 'INR' },
              ],
            },
      );
    }
    if (url === 'https://api.tryclair.com/api/v1/sellerinfra/access-token')
      return Response.json({ token: 'access', clientId: 'app', expiresIn: 3600 });
    if (url === 'https://advertising-api-eu.amazon.com/v2/profiles')
      return Response.json([
        { profileId: 777, countryCode: 'IN', currencyCode: 'INR', timezone: 'Asia/Kolkata' },
      ]);
    throw new Error('Unexpected request ' + url);
  });
  const call = (path: string, body?: unknown) =>
    SELF.fetch(base + '/ui/api' + path, {
      method: body ? 'POST' : 'GET',
      headers: { cookie, 'x-sellerinfra': '1', 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
  const started = await call('/connect', { provider: 'ads', country: 'IN' });
  expect(started.status).toBe(201);
  const id = '00000000-0000-4000-8000-000000000009';
  expect(await (await call('/connect/' + id)).json()).toEqual({ status: 'pending' });
  const done = await (await call('/connect/' + id)).json();
  expect(done).toEqual({
    status: 'done',
    provider: 'ads',
    targets: [
      { amazonId: '777', name: 'Acme IN', country: 'IN', currency: 'INR', connected: false },
    ],
  });
  expect(JSON.stringify(done)).not.toContain('refresh-secret-token');
  expect(await (await call('/connect/' + id)).json()).toMatchObject({ status: 'done' });
  expect(picked).toBe(2);
  const finished = (await (
    await call(`/connect/${id}/finish`, { businessKey: 'Acme Inc', amazonIds: ['777'] })
  ).json()) as any;
  expect(finished.failed).toEqual([]);
  expect(finished.added).toHaveLength(1);
  const accounts = await (
    await SELF.fetch(base + '/ui/api/accounts', { headers: { cookie } })
  ).json();
  expect(accounts).toMatchObject([{ name: 'Acme IN', businessKey: 'Acme Inc', country: 'IN' }]);
});
it('saves, checks, and removes integration keys, and switches the Keepa report with its key', async () => {
  await insertAccount(env);
  await run(
    env.DB,
    "INSERT INTO control_pipeline_state(account_id,job,enabled) VALUES(?,'ext_product_details',0)",
    [sampleAccount.id],
  );
  const cookie = await signedIn();
  const call = (path: string, init: RequestInit = {}) =>
    SELF.fetch(base + '/ui/api' + path, {
      ...init,
      headers: { cookie, 'x-sellerinfra': '1', 'content-type': 'application/json' },
    });
  const enabled = async () =>
    (
      await env.DB.prepare(
        "SELECT enabled FROM control_pipeline_state WHERE job='ext_product_details'",
      ).first<{ enabled: number }>()
    )?.enabled;
  const offered = (await (await call('/integrations')).json()) as { id: string }[];
  expect(offered.map((i) => i.id)).toEqual(['keepa', 'junglescout', 'gemini', 'openai']);
  expect(offered.slice(0, 2)).toMatchObject([
    { id: 'keepa', connected: false, syncs: true, logo: 'keepa.png' },
    { id: 'junglescout', connected: false, syncs: false },
  ]);
  const good = 'k'.repeat(60),
    bad = 'x'.repeat(60);
  const asked: string[] = [];
  vi.stubGlobal('fetch', async (target: RequestInfo | URL) => {
    const url = String(target);
    asked.push(url);
    if (url.startsWith('https://api.keepa.com/token'))
      return new Response('{}', { status: url.includes(good) ? 200 : 400 });
    throw new Error('unexpected fetch ' + url);
  });
  const rejected = await call('/integrations/keepa', {
    method: 'POST',
    body: JSON.stringify({ key: bad }),
  });
  expect(rejected.status).toBe(400);
  expect(await rejected.json()).toMatchObject({ error: { code: 'key_rejected' } });
  expect(await enabled()).toBe(0);
  const saved = await call('/integrations/keepa', {
    method: 'POST',
    body: JSON.stringify({ key: good }),
  });
  expect(saved.status).toBe(200);
  expect(asked).toHaveLength(2);
  expect(await enabled()).toBe(1);
  const stored = await env.DB.prepare(
    "SELECT secret_enc,hint FROM control_integrations WHERE provider='keepa'",
  ).first<{ secret_enc: string; hint: string }>();
  expect(stored!.secret_enc).not.toContain(good);
  expect(stored!.hint).toBe('…kkkk');
  const js = await call('/integrations/junglescout', {
    method: 'POST',
    body: JSON.stringify({ keyName: 'sellerinfra', key: 'j'.repeat(40) }),
  });
  expect(js.status).toBe(200);
  const listed = (await (await call('/integrations')).json()) as Record<string, unknown>[];
  expect(listed.slice(0, 2)).toMatchObject([
    { id: 'keepa', connected: true, fromInstall: false, hint: '…kkkk' },
    { id: 'junglescout', connected: true, hint: '…jjjj' },
  ]);
  expect(JSON.stringify(listed)).not.toContain(good);
  expect((await call('/integrations/keepa', { method: 'DELETE' })).status).toBe(200);
  expect(await enabled()).toBe(0);
  expect((await call('/integrations/other', { method: 'POST', body: '{}' })).status).toBe(404);
});
it('makes live calls only to listed endpoints of connected services, adding the key itself', async () => {
  const { callIntegration, saveIntegration, integrationsForClaude } =
    await import('../../src/integrations');
  const key = 'j'.repeat(40);
  await expect(
    callIntegration(env, {
      integration: 'junglescout',
      method: 'GET',
      path: '/api/share_of_voice',
    }),
  ).rejects.toMatchObject({ code: 'not_connected' });
  await saveIntegration(env, 'junglescout', { key });
  const sent: { url: string; init?: RequestInit }[] = [];
  vi.stubGlobal('fetch', async (target: RequestInfo | URL, init?: RequestInit) => {
    sent.push({ url: String(target), init });
    return Response.json({ echoed: 'Sellerinfra:' + key, data: [1] });
  });
  const out = await callIntegration(env, {
    integration: 'junglescout',
    method: 'GET',
    path: '/api/share_of_voice',
    query: { marketplace: 'us', keyword: 'phone case' },
  });
  expect(sent[0]!.url).toBe(
    'https://developer.junglescout.com/api/share_of_voice?marketplace=us&keyword=phone+case',
  );
  expect((sent[0]!.init!.headers as Record<string, string>).authorization).toBe(
    'Sellerinfra:' + key,
  );
  expect(out.status).toBe(200);
  expect(JSON.stringify(out)).not.toContain(key);
  for (const path of ['/api/../admin', '/api/other', '/api/share_of_voice/x'])
    await expect(
      callIntegration(env, { integration: 'junglescout', method: 'GET', path }),
    ).rejects.toMatchObject({ code: 'path_not_allowed' });
  await expect(
    callIntegration(env, {
      integration: 'junglescout',
      method: 'POST',
      path: '/api/share_of_voice',
    }),
  ).rejects.toMatchObject({ code: 'path_not_allowed' });
  expect(sent).toHaveLength(1);
  const listed = await integrationsForClaude(env);
  expect(listed.find((i) => i.id === 'junglescout')).toMatchObject({
    connected: true,
    endpoints: expect.arrayContaining([
      { method: 'GET', path: '/api/share_of_voice', note: expect.any(String) },
    ]),
  });
  expect(JSON.stringify(listed)).not.toContain(key);
});
it('sums each day of the last 30 for the account charts, per campaign and ad type', async () => {
  await insertAccount(env);
  const day = (n: number) => new Date(Date.UTC(2026, 9, 21 - n)).toISOString().slice(0, 10);
  await run(
    env.DB,
    `INSERT INTO agg_ads_daily(account_id,report_date,ad_product,campaign_id,spend,sales) VALUES
     (?,?,'SP','c1',10,40),(?,?,'SD','c2',5,0),(?,?,'SP','c1',7,20),(?,?,'SP','c1',99,99)`,
    [
      sampleAccount.id,
      day(0),
      sampleAccount.id,
      day(0),
      sampleAccount.id,
      day(1),
      sampleAccount.id,
      day(30),
    ],
  );
  const cookie = await signedIn();
  const trends = (await (
    await SELF.fetch(base + '/ui/api/trends', { headers: { cookie } })
  ).json()) as any;
  expect(trends[sampleAccount.id]).toEqual({
    currency: sampleAccount.currency_code,
    metric: 'ads',
    points: [
      { date: day(1), spend: 7, sales: 20 },
      { date: day(0), spend: 15, sales: 40 },
    ],
  });
});
describe('email login through Cloudflare Access', () => {
  const aud = 'a'.repeat(64);
  const host = 'sellerinfra.test';
  const encode = (value: unknown) =>
    btoa(typeof value === 'string' ? value : JSON.stringify(value))
      .replaceAll('+', '-')
      .replaceAll('/', '_')
      .replace(/=+$/, '');
  // A small stand-in for the Cloudflare API and an Access team's signing keys.
  async function cloudflare(domain: string, options: { org?: boolean } = {}) {
    const pair = (await crypto.subtle.generateKey(
      {
        name: 'RSASSA-PKCS1-v1_5',
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: 'SHA-256',
      },
      true,
      ['sign', 'verify'],
    )) as CryptoKeyPair;
    const jwk = (await crypto.subtle.exportKey('jwk', pair.publicKey)) as JsonWebKey;
    const apps: Record<string, unknown>[] = [],
      policies: Record<string, unknown>[] = [],
      idps: Record<string, unknown>[] = [],
      calls: string[] = [];
    let n = 0;
    const ok = (result: unknown) => Response.json({ success: true, result });
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.pathname === '/cdn-cgi/access/certs') {
        expect(url.host).toBe(domain);
        return Response.json({ keys: [{ ...jwk, kid: 'k1' }] });
      }
      expect(url.host).toBe('api.cloudflare.com');
      expect(new Headers(init?.headers).get('authorization')).toBe('Bearer ' + 'c'.repeat(40));
      const method = init?.method ?? 'GET',
        path = url.pathname.replace('/client/v4', ''),
        body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push(`${method} ${path}`);
      if (path === '/accounts') return ok([{ id: 'acct1' }]);
      const base = '/accounts/acct1/access';
      if (path === base + '/organizations')
        return options.org === false
          ? Response.json({ success: false }, { status: 404 })
          : ok({ auth_domain: domain });
      if (path === base + '/identity_providers')
        return method === 'POST' ? (idps.push({ id: 'idp1', ...body }), ok(idps[0])) : ok(idps);
      for (const [name, store] of [
        ['apps', apps],
        ['policies', policies],
      ] as const) {
        if (path === `${base}/${name}`) {
          if (method === 'GET') return ok(store);
          const item = { id: name + ++n, aud: name === 'apps' ? aud : undefined, ...body };
          store.push(item);
          return ok(item);
        }
        const m = new RegExp(`^${base}/${name}/([a-z0-9]+)$`).exec(path);
        const i = m ? store.findIndex((x) => x.id === m[1]) : -1;
        if (m && i < 0) return Response.json({ success: false }, { status: 404 });
        if (m && method === 'GET') return ok(store[i]);
        if (m && method === 'PUT') return ok((store[i] = { ...store[i], ...body }));
        if (m && method === 'DELETE') return ok(store.splice(i, 1)[0]);
      }
      if (path === base + '/organizations/revoke_user') return ok(true);
      throw new Error('unexpected ' + method + ' ' + path);
    });
    vi.stubGlobal('fetch', fetchMock);
    const sign = async (claims: Record<string, unknown>, kid = 'k1') => {
      const head = encode({ alg: 'RS256', kid }) + '.' + encode(claims);
      const signature = await crypto.subtle.sign(
        'RSASSA-PKCS1-v1_5',
        pair.privateKey,
        new TextEncoder().encode(head),
      );
      return head + '.' + encode(String.fromCharCode(...new Uint8Array(signature)));
    };
    const good = {
      aud: [aud],
      iss: `https://${domain}`,
      email: 'owner@example.com',
      exp: Math.floor(Date.now() / 1000) + 3600,
    };
    return { sign, good, apps, policies, idps, calls, fetchMock };
  }
  const call = (path: string, init: { token?: string; cookie?: string; body?: unknown } = {}) =>
    handleUI(
      new Request(`https://${host}/ui/api${path}`, {
        method: init.body === undefined ? 'GET' : 'POST',
        headers: {
          'x-sellerinfra': '1',
          ...(init.token ? { 'cf-access-jwt-assertion': init.token } : {}),
          ...(init.cookie ? { cookie: init.cookie } : {}),
        },
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
      }),
      env,
    );
  const key = 'c'.repeat(40);
  it('turns on from the Team page, then lets Access logins in and manages the list', async () => {
    const cf = await cloudflare('one.cloudflareaccess.com');
    const cookie = await signedIn();
    expect(await (await call('/team', { cookie })).json()).toMatchObject({ on: false });
    expect((await call('/me', { token: await cf.sign(cf.good) })).status).toBe(401);
    const on = await call('/team/enable', { cookie, body: { key, email: 'Owner@Example.com' } });
    expect(on.status).toBe(200);
    expect(await on.json()).toEqual({
      on: true,
      emails: ['owner@example.com'],
      teamDomain: 'one.cloudflareaccess.com',
    });
    // The open paths are set up before the login, and the key is not stored in plain text.
    expect(cf.apps.map((a) => a.domain)).toEqual([`${host}/mcp`, host]);
    expect(cf.apps[0]!.destinations).toContainEqual({ type: 'public', uri: `${host}/api` });
    expect(cf.policies.map((p) => p.decision)).toEqual(['bypass', 'allow']);
    expect(cf.idps).toHaveLength(1);
    const row = await env.DB.prepare('SELECT token_enc FROM control_access').first<{
      token_enc: string;
    }>();
    expect(row!.token_enc).not.toContain(key);
    // Running it again reuses everything rather than adding copies.
    await call('/team/enable', { cookie, body: { key, email: 'owner@example.com' } });
    expect(cf.apps).toHaveLength(2);
    expect(cf.policies).toHaveLength(2);
    const me = await call('/me', { token: await cf.sign(cf.good) });
    expect(me.status).toBe(200);
    expect(await me.json()).toMatchObject({ access: true });
    expect((await call('/accounts', { token: await cf.sign(cf.good) })).status).toBe(200);
    const token = await cf.sign(cf.good);
    const added = await call('/team/add', { token, body: { email: 'teammate@example.com' } });
    expect(await added.json()).toMatchObject({
      emails: ['owner@example.com', 'teammate@example.com'],
    });
    expect(cf.policies[1]!.include).toEqual([
      { email: { email: 'owner@example.com' } },
      { email: { email: 'teammate@example.com' } },
    ]);
    await call('/team/remove', { token, body: { email: 'teammate@example.com' } });
    expect(cf.calls).toContain('POST /accounts/acct1/access/organizations/revoke_user');
    const last = await call('/team/remove', { token, body: { email: 'owner@example.com' } });
    expect(last.status).toBe(409);
    expect((await call('/team/add', { token, body: { email: 'nope' } })).status).toBe(400);
    const off = await call('/team/disable', { token, body: {} });
    expect(await off.json()).toMatchObject({ on: false });
    expect(cf.apps).toHaveLength(0);
    expect(cf.policies).toHaveLength(0);
    expect((await call('/me', { token: await cf.sign(cf.good) })).status).toBe(401);
  });
  it('asks for the Zero Trust sign-up first and keeps Access off', async () => {
    await cloudflare('two.cloudflareaccess.com', { org: false });
    const cookie = await signedIn();
    const res = await call('/team/enable', { cookie, body: { key, email: 'owner@example.com' } });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe(
      'zero_trust_missing',
    );
    expect(await (await call('/team', { cookie })).json()).toMatchObject({ on: false });
  });
  it('rejects forged, expired, foreign and wrong-audience tokens', async () => {
    const other = await cloudflare('four.cloudflareaccess.com');
    const cf = await cloudflare('three.cloudflareaccess.com');
    const cookie = await signedIn();
    await call('/team/enable', { cookie, body: { key, email: 'owner@example.com' } });
    const tokens = [
      await cf.sign({ ...cf.good, exp: Math.floor(Date.now() / 1000) - 5 }),
      await cf.sign({ ...cf.good, aud: ['b'.repeat(64)] }),
      await cf.sign({ ...cf.good, iss: 'https://four.cloudflareaccess.com' }),
      await cf.sign(cf.good, 'unknown'),
      await other.sign(cf.good),
      (await cf.sign(cf.good)).replace(
        /\.[^.]+\./,
        '.' + encode({ ...cf.good, email: 'x@y.z' }) + '.',
      ),
      'not-a-token',
    ];
    for (const token of tokens) expect((await call('/me', { token })).status).toBe(401);
  });
});
