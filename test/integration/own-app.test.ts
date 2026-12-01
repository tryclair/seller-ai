import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { env as bindings } from 'cloudflare:test';
import { fakeEnv, resetDB } from '../helpers';
import { one } from '../../src/db/client';
import { saveSettings, connectModes } from '../../src/settings';
import {
  consentUrl,
  startConnect,
  connectState,
  finishConnect,
  connectWithToken,
} from '../../src/ui/connect';
import { handleFetch } from '../../src/app';
import { signInLink } from '../../src/ui/auth';
import { decrypt } from '../../src/auth/crypto';
import type { Env } from '../../src/types';

// Connecting Amazon with the owner's own Ads API or SP-API app, with no license. Runs on both hosts.
const ADS = {
  clientId: 'amzn1.application-oa2-client.' + 'a'.repeat(32),
  clientSecret: 'ads-secret-' + 'x'.repeat(30),
};
const SP = {
  clientId: 'amzn1.application-oa2-client.' + 'b'.repeat(32),
  clientSecret: 'sp-secret-' + 'y'.repeat(30),
  appId: 'amzn1.sp.solution.11111111-2222-3333-4444-555555555555',
  draft: true,
};
const ORIGIN = 'https://seller.test';
const bg = { waitUntil: () => {} };
let env: Env;
beforeEach(async () => {
  env = {
    ...fakeEnv(bindings.DB),
    MCP_ACCESS_KEY: 'mcp-test',
    CLAIR_API_URL: undefined,
    SELLERINFRA_LICENSE: undefined,
    LWA_CLIENT_ID: undefined,
    LWA_CLIENT_SECRET: undefined,
  } as Env;
  await resetDB(env);
});
afterEach(() => vi.unstubAllGlobals());
// Fakes Amazon: the token endpoint and the Ads profile list.
function fakeAmazon(seen: { body?: URLSearchParams; urls: string[] }) {
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    seen.urls.push(url);
    if (url === 'https://api.amazon.com/auth/o2/token') {
      const body = new URLSearchParams(String(init?.body));
      if (body.get('grant_type') === 'authorization_code') {
        seen.body = body;
        return Response.json({ refresh_token: 'Atzr|own-refresh', access_token: 'a' });
      }
      return Response.json({ access_token: 'access', expires_in: 3600 });
    }
    if (url.endsWith('/v2/profiles'))
      return Response.json([
        {
          profileId: 111,
          countryCode: 'DE',
          currencyCode: 'EUR',
          accountInfo: { name: 'Acme DE' },
        },
      ]);
    if (url.includes('/sellers/v1/marketplaceParticipations'))
      return Response.json({
        payload: [
          { marketplace: { id: 'A1PA6795UKMFR9' }, participation: { isParticipating: true } },
        ],
      });
    throw new Error('Unexpected request: ' + url);
  });
}

describe('own Amazon app keys', () => {
  it('turns on Connect Amazon per account kind without a license', async () => {
    expect(await connectModes(env)).toEqual({ ads: null, seller: null, vendor: null });
    await saveSettings(env, { adsApp: ADS });
    expect(await connectModes(env)).toEqual({ ads: 'own', seller: null, vendor: null });
    await saveSettings(env, { spApp: SP });
    expect(await connectModes(env)).toEqual({ ads: 'own', seller: 'own', vendor: 'own' });
  });
  it('refuses keys in the wrong shape and stores secrets encrypted', async () => {
    await expect(saveSettings(env, { adsApp: { ...ADS, clientId: 'nope' } })).rejects.toMatchObject(
      {
        code: 'invalid_client_id',
      },
    );
    await expect(saveSettings(env, { spApp: { ...SP, appId: 'nope' } })).rejects.toMatchObject({
      code: 'invalid_app_id',
    });
    await saveSettings(env, { adsApp: ADS });
    const row = await one<{ value_enc: string }>(
      env.DB,
      "SELECT value_enc FROM control_settings WHERE name='ads_client_secret'",
    );
    expect(row!.value_enc).not.toContain('ads-secret');
  });
  it('builds Amazon consent addresses for the region and marketplace', () => {
    const ads = new URL(
      consentUrl('ads', 'DE', ADS, 'state-1234', ORIGIN + '/ui/connect/callback'),
    );
    expect(ads.origin + ads.pathname).toBe('https://eu.account.amazon.com/ap/oa');
    expect(ads.searchParams.get('scope')).toBe('advertising::campaign_management');
    expect(ads.searchParams.get('client_id')).toBe(ADS.clientId);
    const seller = new URL(consentUrl('seller', 'DE', SP, 'state-1234', ORIGIN + '/cb'));
    expect(seller.origin).toBe('https://sellercentral.amazon.de');
    expect(seller.searchParams.get('application_id')).toBe(SP.appId);
    expect(seller.searchParams.get('version')).toBe('beta');
    const vendor = new URL(
      consentUrl('vendor', 'US', { ...SP, draft: false }, 'state-1234', ORIGIN + '/cb'),
    );
    expect(vendor.origin).toBe('https://vendorcentral.amazon.com');
    expect(vendor.searchParams.has('version')).toBe(false);
  });
  it('runs the Ads consent end to end and saves accounts with the owner’s keys', async () => {
    await saveSettings(env, { adsApp: ADS });
    const seen: { body?: URLSearchParams; urls: string[] } = { urls: [] };
    fakeAmazon(seen);
    const started = await startConnect(env, { provider: 'ads', country: 'DE' }, ORIGIN);
    expect(seen.urls).toEqual([]); // Nothing went to Clair.
    expect(await connectState(env, started.sessionId)).toEqual({ status: 'pending' });

    // Amazon sends the signed-in owner back.
    const { url } = await signInLink(env, ORIGIN);
    const cookie = (await handleFetch(new Request(url), env, bg)).headers
      .get('set-cookie')!
      .split(';')[0]!;
    const back = await handleFetch(
      new Request(`${ORIGIN}/ui/connect/callback?code=amazon-code&state=${started.sessionId}`, {
        headers: { cookie },
      }),
      env,
      bg,
    );
    expect(back.status).toBe(200);
    expect(await back.text()).toContain('Amazon is connected');
    expect(seen.body!.get('client_secret')).toBe(ADS.clientSecret);
    expect(seen.body!.get('redirect_uri')).toBe(ORIGIN + '/ui/connect/callback');

    const state = await connectState(env, started.sessionId);
    expect(state).toMatchObject({
      status: 'done',
      targets: [{ amazonId: '111', name: 'Acme DE', country: 'DE', currency: 'EUR' }],
    });
    const result = await finishConnect(env, started.sessionId, {
      businessKey: 'acme',
      amazonIds: ['111'],
    });
    expect(result.added).toHaveLength(1);
    const account = await one<{
      lwa_client_id: string;
      lwa_client_secret_enc: string;
      refresh_token_enc: string;
    }>(
      env.DB,
      'SELECT lwa_client_id,lwa_client_secret_enc,refresh_token_enc FROM control_accounts',
    );
    expect(account!.lwa_client_id).toBe(ADS.clientId);
    expect(await decrypt(account!.lwa_client_secret_enc, env.TOKEN_ENC_KEY)).toBe(ADS.clientSecret);
    expect(await decrypt(account!.refresh_token_enc, env.TOKEN_ENC_KEY)).toBe('Atzr|own-refresh');
    expect(seen.urls.some((u) => u.includes('tryclair'))).toBe(false);
  });
  it('needs a signed-in owner and a sign-in this install started', async () => {
    await saveSettings(env, { adsApp: ADS });
    const started = await startConnect(env, { provider: 'ads', country: 'DE' }, ORIGIN);
    const anon = await handleFetch(
      new Request(`${ORIGIN}/ui/connect/callback?code=x&state=${started.sessionId}`),
      env,
      bg,
    );
    expect(anon.status).toBe(303);
    const { url } = await signInLink(env, ORIGIN);
    const cookie = (await handleFetch(new Request(url), env, bg)).headers
      .get('set-cookie')!
      .split(';')[0]!;
    const unknown = await handleFetch(
      new Request(
        `${ORIGIN}/ui/connect/callback?code=x&state=00000000-0000-0000-0000-000000000000`,
        {
          headers: { cookie },
        },
      ),
      env,
      bg,
    );
    expect(unknown.status).toBe(410);
    const refused = await handleFetch(
      new Request(`${ORIGIN}/ui/connect/callback?error=access_denied&state=${started.sessionId}`, {
        headers: { cookie },
      }),
      env,
      bg,
    );
    expect(await refused.text()).toContain('not approved');
    expect(await connectState(env, started.sessionId)).toEqual({ status: 'denied' });
  });
  it('accepts a pasted refresh token for a private SP-API app', async () => {
    await saveSettings(env, { spApp: SP });
    const seen: { urls: string[] } = { urls: [] };
    fakeAmazon(seen);
    await expect(
      connectWithToken(env, {
        provider: 'seller',
        country: 'DE',
        refreshToken: 'Atzr|pasted-token',
      }),
    ).rejects.toMatchObject({ code: 'seller_id_required' });
    const { sessionId } = await connectWithToken(env, {
      provider: 'seller',
      country: 'DE',
      refreshToken: 'Atzr|pasted-token',
      sellingPartnerId: 'A1SELLER0001',
    });
    expect(await connectState(env, sessionId)).toMatchObject({
      status: 'done',
      targets: [{ amazonId: 'A1SELLER0001', country: 'DE' }],
    });
    const result = await finishConnect(env, sessionId, {
      businessKey: 'acme',
      amazonIds: ['A1SELLER0001'],
    });
    expect(result.added).toHaveLength(1);
    const account = await one<{ lwa_client_id: string }>(
      env.DB,
      'SELECT lwa_client_id FROM control_accounts',
    );
    expect(account!.lwa_client_id).toBe(SP.clientId);
  });
});
