import { z } from 'zod';
import type { Env } from '../types';
import { one, run, now } from '../db/client';
import { encrypt, decrypt } from '../auth/crypto';
import { sha256 } from '../util';
import { AppError } from '../errors';
import { addAccount } from '../api/accounts';
import { adsHost, marketplace } from '../amazon/marketplaces';
import { callbackUrl, ownApp, type OwnApp } from '../settings';
import { mintAccessToken } from '../amazon/lwa';
// Amazon consent from the setup page, in one of two ways:
// - License: Clair runs the consent with its approved app. The engine collects the result once.
// - Own app: the owner saved their own Ads API or SP-API app keys in Settings. The engine sends
//   them to Amazon itself, Amazon returns to /ui/connect/callback, and the engine swaps the code
//   for a refresh token with the owner's secret. Nothing goes through Clair.
// Either way the result is kept encrypted for 30 minutes until the owner picks accounts.
type Kind = 'ads' | 'seller' | 'vendor';
interface Pickup {
  status: 'pending' | 'denied' | 'done';
  provider?: Kind;
  country?: string;
  refreshToken?: string;
  sellingPartnerId?: string;
  profiles?: {
    profileId: string;
    name: string | null;
    countryCode: string | null;
    currencyCode: string | null;
  }[];
  // Set when the owner's own app ran the consent.
  own?: boolean;
}
export const connectAvailable = (env: Env) => !!(env.CLAIR_API_URL && env.SELLERINFRA_LICENSE);
async function clair<T>(env: Env, path: string, init: RequestInit = {}): Promise<T> {
  if (!connectAvailable(env))
    throw new AppError(
      'connect_unavailable',
      'This install uses its own Amazon app. Add accounts through the API.',
      409,
    );
  let response: Response;
  try {
    response = await fetch(`${new URL(env.CLAIR_API_URL!).origin}/api/v1/sellerinfra${path}`, {
      ...init,
      headers: {
        authorization: 'Bearer ' + env.SELLERINFRA_LICENSE,
        'content-type': 'application/json',
      },
      signal: AbortSignal.timeout(20000),
    });
  } catch {
    throw new AppError(
      'clair_unreachable',
      'Could not reach the Amazon connection service. Try again in a minute.',
      503,
      true,
    );
  }
  if (response.status === 401)
    throw new AppError(
      'license_invalid',
      'Your Sellerinfra license is not active. Contact Clair.',
      403,
    );
  if (response.status === 404 || response.status === 410)
    throw new AppError('consent_expired', 'This Amazon sign-in expired. Start again.', 410);
  if (!response.ok)
    throw new AppError(
      'clair_failed',
      'The Amazon connection service had a problem. Try again.',
      502,
      true,
    );
  return response.json() as Promise<T>;
}
const KEEP_MS = 30 * 60 * 1000;
async function keep(env: Env, sessionId: string, result: Pickup) {
  await run(
    env.DB,
    "INSERT OR REPLACE INTO control_ui_tokens(hash,kind,payload,expires_at) VALUES(?,'connect',?,?)",
    [
      await sha256('connect:' + sessionId),
      await encrypt(JSON.stringify(result), env.TOKEN_ENC_KEY),
      new Date(Date.now() + KEEP_MS).toISOString(),
    ],
  );
}
const newSession = () => crypto.randomUUID();
export async function startConnect(env: Env, body: unknown, origin = '') {
  const input = z
    .object({ provider: z.enum(['ads', 'seller', 'vendor']), country: z.string().length(2) })
    .strict()
    .parse(body);
  marketplace(input.country);
  const app = await ownApp(env, input.provider);
  if (app) {
    const sessionId = newSession(),
      country = input.country.toUpperCase();
    await keep(env, sessionId, { status: 'pending', provider: input.provider, country, own: true });
    return {
      sessionId,
      url: consentUrl(input.provider, country, app, sessionId, callbackUrl(env, origin)),
    };
  }
  return clair<{ sessionId: string; url: string }>(env, '/connect', {
    method: 'POST',
    body: JSON.stringify({ provider: input.provider, country: input.country.toUpperCase() }),
  });
}
const SESSION = /^[A-Za-z0-9-]{8,80}$/;
async function saved(env: Env, sessionId: string): Promise<Pickup | undefined> {
  const row = await one<{ payload: string }>(
    env.DB,
    "SELECT payload FROM control_ui_tokens WHERE hash=? AND kind='connect' AND expires_at>?",
    [await sha256('connect:' + sessionId), now()],
  );
  return row ? JSON.parse(await decrypt(row.payload, env.TOKEN_ENC_KEY)) : undefined;
}
// Clair hands a finished consent over once, so the engine keeps it until the user picks accounts.
async function pickup(env: Env, sessionId: string): Promise<Pickup> {
  if (!SESSION.test(sessionId))
    throw new AppError('consent_expired', 'This Amazon sign-in expired. Start again.', 410);
  const kept = await saved(env, sessionId);
  if (kept) return kept;
  const result = await clair<Pickup>(env, '/connect/' + encodeURIComponent(sessionId));
  if (result.status === 'done') await keep(env, sessionId, result);
  return result;
}
export interface Target {
  amazonId: string;
  name: string | null;
  country: string;
  currency: string | null;
  connected: boolean;
}
function targetsOf(result: Pickup): Target[] {
  if (result.provider === 'ads')
    return (result.profiles ?? [])
      .filter((p) => p.countryCode)
      .map((p) => ({
        amazonId: String(p.profileId),
        name: p.name,
        country: p.countryCode!.toUpperCase(),
        currency: p.currencyCode,
        connected: false,
      }));
  return result.sellingPartnerId
    ? [
        {
          amazonId: result.sellingPartnerId,
          name: null,
          country: result.country!.toUpperCase(),
          currency: marketplace(result.country!).currency,
          connected: false,
        },
      ]
    : [];
}
export async function connectState(env: Env, sessionId: string) {
  const result = await pickup(env, sessionId);
  if (result.status !== 'done') return { status: result.status };
  const targets = targetsOf(result);
  for (const t of targets) {
    let market;
    try {
      market = marketplace(t.country);
    } catch {
      continue;
    }
    t.connected = !!(await one(
      env.DB,
      'SELECT 1 FROM control_accounts WHERE kind=? AND amazon_id=? AND marketplace_id=?',
      [result.provider, t.amazonId, market.id],
    ));
  }
  return { status: 'done' as const, provider: result.provider, targets };
}
export async function finishConnect(env: Env, sessionId: string, body: unknown) {
  const input = z
    .object({
      businessKey: z.string().trim().min(1).max(128),
      amazonIds: z.array(z.string().min(1).max(128)).min(1).max(50),
    })
    .strict()
    .parse(body);
  const result = await pickup(env, sessionId);
  if (result.status !== 'done' || !result.refreshToken)
    throw new AppError('consent_pending', 'Amazon has not approved access yet.', 409);
  const targets = targetsOf(result).filter((t) => input.amazonIds.includes(t.amazonId));
  // Accounts connected with the owner's own app carry its keys, so their tokens never need Clair.
  const app = result.own ? await ownApp(env, result.provider!) : undefined;
  if (result.own && !app)
    throw new AppError(
      'app_removed',
      'Your Amazon app keys were removed from Settings. Add them again, then connect.',
      409,
    );
  const added: { amazonId: string; id: string }[] = [],
    failed: { amazonId: string; message: string }[] = [];
  for (const t of targets)
    try {
      const saved = await addAccount(env, {
        kind: result.provider,
        amazonId: t.amazonId,
        country: t.country,
        businessKey: input.businessKey,
        ...(t.name ? { name: t.name } : {}),
        refreshToken: result.refreshToken,
        ...(app ? { lwaClientId: app.clientId, lwaClientSecret: app.clientSecret } : {}),
      });
      added.push({ amazonId: t.amazonId, id: saved.id });
    } catch (error) {
      failed.push({
        amazonId: t.amazonId,
        message: error instanceof AppError ? error.message : 'Amazon did not accept this account.',
      });
    }
  if (added.length)
    await run(env.DB, "DELETE FROM control_ui_tokens WHERE hash=? AND kind='connect'", [
      await sha256('connect:' + sessionId),
    ]);
  return { added, failed };
}

// Where Amazon asks the owner to approve their own app. Ads use Login with Amazon for the region.
// Seller and Vendor Central use the marketplace's own consent page.
const LWA_AUTHORIZE = {
  NA: 'https://www.amazon.com/ap/oa',
  EU: 'https://eu.account.amazon.com/ap/oa',
  FE: 'https://apac.account.amazon.com/ap/oa',
} as const;
const CENTRAL_DOMAIN: Record<string, string> = {
  US: 'amazon.com',
  CA: 'amazon.ca',
  MX: 'amazon.com.mx',
  BR: 'amazon.com.br',
  UK: 'amazon.co.uk',
  GB: 'amazon.co.uk',
  DE: 'amazon.de',
  FR: 'amazon.fr',
  IT: 'amazon.it',
  ES: 'amazon.es',
  NL: 'amazon.nl',
  SE: 'amazon.se',
  PL: 'amazon.pl',
  BE: 'amazon.com.be',
  IN: 'amazon.in',
  AE: 'amazon.ae',
  SA: 'amazon.sa',
  TR: 'amazon.com.tr',
  EG: 'amazon.eg',
  JP: 'amazon.co.jp',
  AU: 'amazon.com.au',
  SG: 'amazon.sg',
};
export function consentUrl(
  provider: Kind,
  country: string,
  app: OwnApp,
  state: string,
  redirectUri: string,
) {
  if (provider === 'ads') {
    const url = new URL(LWA_AUTHORIZE[marketplace(country).region]);
    url.search = new URLSearchParams({
      client_id: app.clientId,
      scope: 'advertising::campaign_management',
      response_type: 'code',
      redirect_uri: redirectUri,
      state,
    }).toString();
    return url.toString();
  }
  const site = provider === 'vendor' ? 'vendorcentral' : 'sellercentral';
  const url = new URL(`https://${site}.${CENTRAL_DOMAIN[country] ?? 'amazon.com'}/apps/authorize/consent`);
  url.search = new URLSearchParams({
    application_id: app.appId!,
    state,
    redirect_uri: redirectUri,
    // Amazon needs this for an app that is not yet listed on the Appstore.
    ...(app.draft ? { version: 'beta' } : {}),
  }).toString();
  return url.toString();
}
async function exchangeCode(app: OwnApp, code: string, redirectUri: string) {
  let response: Response;
  try {
    response = await fetch('https://api.amazon.com/auth/o2/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri,
        client_id: app.clientId,
        client_secret: app.clientSecret,
      }),
      signal: AbortSignal.timeout(30000),
    });
  } catch {
    throw new AppError('amazon_unreachable', 'Could not reach Amazon. Try again.', 503, true);
  }
  const data = (await response.json().catch(() => ({}))) as {
    refresh_token?: string;
    error?: string;
  };
  if (!response.ok || !data.refresh_token)
    throw new AppError(
      'code_exchange_failed',
      data.error === 'invalid_client'
        ? 'Amazon did not accept your app keys. Check the client ID and secret in Settings.'
        : 'Amazon did not accept the sign-in. Check the return address on your Amazon app, then try again.',
      400,
    );
  return data.refresh_token;
}
async function adsProfiles(app: OwnApp, refreshToken: string, country: string) {
  const token = await mintAccessToken(app.clientId, app.clientSecret, refreshToken);
  const response = await fetch(adsHost(marketplace(country).region) + '/v2/profiles', {
    headers: {
      authorization: 'Bearer ' + token.token,
      'Amazon-Advertising-API-ClientId': app.clientId,
    },
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new AppError(
      'profiles_failed',
      'Amazon Ads did not list your ad profiles. Check that your app has Ads API access.',
      502,
    );
  }
  const profiles = (await response.json()) as {
    profileId: string | number;
    countryCode?: string;
    currencyCode?: string;
    accountInfo?: { name?: string };
  }[];
  return profiles.map((p) => ({
    profileId: String(p.profileId),
    name: p.accountInfo?.name ?? null,
    countryCode: p.countryCode ?? null,
    currencyCode: p.currencyCode ?? null,
  }));
}
const page = (title: string, text: string, status = 200) =>
  new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><body style="font:17px system-ui;max-width:30rem;margin:12vh auto;padding:24px;line-height:1.5"><h1 style="font-size:22px">${title}</h1><p>${text}</p><p><a href="/#/connect">Back to the setup page</a></p></body></html>`,
    {
      status,
      headers: {
        'content-type': 'text/html;charset=utf-8',
        'cache-control': 'no-store',
        'referrer-policy': 'no-referrer',
        'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'",
      },
    },
  );
// Amazon sends the owner back here after they approve (or refuse) their own app.
export async function connectCallback(env: Env, url: URL): Promise<Response> {
  const sessionId = url.searchParams.get('state') ?? '';
  const kept = SESSION.test(sessionId) ? await saved(env, sessionId) : undefined;
  if (!kept?.own || kept.status !== 'pending')
    return page('This sign-in expired', 'Start again from Connect Amazon.', 410);
  const code = url.searchParams.get('code') ?? url.searchParams.get('spapi_oauth_code');
  if (!code) {
    await keep(env, sessionId, { ...kept, status: 'denied' });
    return page('Access was not approved', 'Nothing was connected. You can close this tab.');
  }
  const app = await ownApp(env, kept.provider!);
  if (!app)
    return page('Your app keys are missing', 'Add your Amazon app keys in Settings, then start again.', 409);
  try {
    const refreshToken = await exchangeCode(app, code, callbackUrl(env, url.origin));
    const done: Pickup =
      kept.provider === 'ads'
        ? { ...kept, status: 'done', refreshToken, profiles: await adsProfiles(app, refreshToken, kept.country!) }
        : {
            ...kept,
            status: 'done',
            refreshToken,
            sellingPartnerId: url.searchParams.get('selling_partner_id') ?? undefined,
          };
    await keep(env, sessionId, done);
  } catch (error) {
    return page(
      'Amazon sign-in did not finish',
      error instanceof AppError ? error.message : 'Try again from Connect Amazon.',
      400,
    );
  }
  return page('Amazon is connected', 'Go back to the setup page tab to pick what to sync. You can close this tab.');
}
// For a refresh token the owner already has, for example from authorizing their own private
// SP-API app in Seller Central. Checks it with Amazon, then continues like a finished sign-in.
export async function connectWithToken(env: Env, body: unknown) {
  const input = z
    .object({
      provider: z.enum(['ads', 'seller', 'vendor']),
      country: z.string().length(2),
      refreshToken: z.string().trim().min(10).max(8192),
      sellingPartnerId: z.string().trim().min(5).max(64).optional(),
    })
    .strict()
    .parse(body);
  marketplace(input.country);
  const app = await ownApp(env, input.provider);
  if (!app)
    throw new AppError('no_app', 'Add your Amazon app keys in Settings first.', 409);
  const country = input.country.toUpperCase();
  let result: Pickup;
  if (input.provider === 'ads')
    result = {
      status: 'done',
      provider: 'ads',
      country,
      own: true,
      refreshToken: input.refreshToken,
      profiles: await adsProfiles(app, input.refreshToken, country),
    };
  else {
    if (!input.sellingPartnerId)
      throw new AppError('seller_id_required', 'Add your Merchant Token (seller ID) too.');
    await mintAccessToken(app.clientId, app.clientSecret, input.refreshToken);
    result = {
      status: 'done',
      provider: input.provider,
      country,
      own: true,
      refreshToken: input.refreshToken,
      sellingPartnerId: input.sellingPartnerId,
    };
  }
  const sessionId = newSession();
  await keep(env, sessionId, result);
  return { sessionId };
}
