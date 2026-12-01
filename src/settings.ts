import { z } from 'zod';
import type { AccountKind, Env } from './types';
import { all, run, now } from './db/client';
import { encrypt, decrypt } from './auth/crypto';
import { AppError } from './errors';

// Install settings saved on the setup page. A one-click or Docker install has no installer to
// set Worker secrets, so the owner adds them here: a license key, or their own Amazon app keys.
// A saved license wins over the same Worker secret.
export const DEFAULT_BROKER = 'https://api.tryclair.com';
const LICENSE = /^si_[A-Za-z0-9_-]{43}$/;
const NAMES = [
  'license',
  'broker_url',
  'ads_client_id',
  'ads_client_secret',
  'sp_client_id',
  'sp_client_secret',
  'sp_app_id',
  'sp_app_draft',
] as const;
type Name = (typeof NAMES)[number];
type Saved = Partial<Record<Name, string>>;

async function saved(env: Env): Promise<Saved> {
  if (!env.TOKEN_ENC_KEY) return {};
  const rows = await all<{ name: Name; value_enc: string }>(
    env.DB,
    'SELECT name,value_enc FROM control_settings',
  );
  const out: Saved = {};
  for (const r of rows) out[r.name] = await decrypt(r.value_enc, env.TOKEN_ENC_KEY);
  return out;
}

export async function withSettings(env: Env): Promise<Env> {
  const s = await saved(env);
  if (!s.license && !s.broker_url) return env;
  const license = s.license ?? env.SELLERINFRA_LICENSE;
  return {
    ...env,
    SELLERINFRA_LICENSE: license,
    CLAIR_API_URL: s.broker_url ?? env.CLAIR_API_URL ?? (license ? DEFAULT_BROKER : undefined),
  };
}

// The owner's own Amazon app for an account kind: the Ads API app for ads, the SP-API app for
// Seller and Vendor Central. Undefined when none is saved.
export interface OwnApp {
  clientId: string;
  clientSecret: string;
  appId?: string;
  draft?: boolean;
}
export async function ownApp(env: Env, kind: AccountKind): Promise<OwnApp | undefined> {
  const s = await saved(env);
  if (kind === 'ads')
    return s.ads_client_id && s.ads_client_secret
      ? { clientId: s.ads_client_id, clientSecret: s.ads_client_secret }
      : undefined;
  return s.sp_client_id && s.sp_client_secret && s.sp_app_id
    ? {
        clientId: s.sp_client_id,
        clientSecret: s.sp_client_secret,
        appId: s.sp_app_id,
        draft: s.sp_app_draft !== '0',
      }
    : undefined;
}
// How each account kind connects: with the owner's own app, through the license, or not at all.
export async function connectModes(env: Env) {
  const license = !!(env.CLAIR_API_URL && env.SELLERINFRA_LICENSE);
  const mode = async (kind: AccountKind) =>
    (await ownApp(env, kind)) ? ('own' as const) : license ? ('license' as const) : null;
  return { ads: await mode('ads'), seller: await mode('seller'), vendor: await mode('vendor') };
}
export const callbackUrl = (env: Env, origin: string) =>
  (env.PUBLIC_URL ?? origin) + '/ui/connect/callback';

// What the setup page shows: never a secret, only its last 4 characters.
export async function settingsView(env: Env, origin: string) {
  const rows = await all<{ name: Name; hint: string; updated_at: string }>(
    env.DB,
    'SELECT name,hint,updated_at FROM control_settings',
  );
  const row = (name: Name) => rows.find((r) => r.name === name);
  const s = await saved(env);
  const license = row('license');
  return {
    license: license
      ? { source: 'page', hint: license.hint, updatedAt: license.updated_at }
      : env.SELLERINFRA_LICENSE
        ? { source: 'install', hint: env.SELLERINFRA_LICENSE.slice(-4), updatedAt: null }
        : null,
    brokerUrl: env.CLAIR_API_URL ?? null,
    ownApp: !!(env.LWA_CLIENT_ID && env.LWA_CLIENT_SECRET),
    adsApp: s.ads_client_id
      ? { clientId: s.ads_client_id, secretHint: row('ads_client_secret')?.hint ?? '' }
      : null,
    spApp: s.sp_client_id
      ? {
          clientId: s.sp_client_id,
          secretHint: row('sp_client_secret')?.hint ?? '',
          appId: s.sp_app_id ?? '',
          draft: s.sp_app_draft !== '0',
        }
      : null,
    callbackUrl: callbackUrl(env, origin),
    mcpUrl: (env.PUBLIC_URL ?? origin) + '/mcp',
  };
}

const CLIENT_ID = /^amzn1\.application-oa2-client\.[a-z0-9]{32}$/,
  APP_ID = /^amzn1\.(sp\.solution|sellerapps\.app)\.[a-z0-9-]{8,80}$/;
const text = z.string().trim().max(400);
const input = z
  .object({
    license: text.optional(),
    brokerUrl: text.optional(),
    adsApp: z.object({ clientId: text, clientSecret: text }).strict().optional(),
    spApp: z
      .object({ clientId: text, clientSecret: text, appId: text, draft: z.boolean() })
      .strict()
      .optional(),
  })
  .strict();
function checkClient(clientId: string, clientSecret: string) {
  if (!CLIENT_ID.test(clientId))
    throw new AppError(
      'invalid_client_id',
      'The client ID starts with amzn1.application-oa2-client. Copy it from your app’s login settings.',
    );
  if (clientSecret.length < 20)
    throw new AppError('invalid_client_secret', 'Paste the full client secret.');
}
export async function saveSettings(env: Env, body: unknown) {
  const v = input.parse(body);
  const writes: [Name, string][] = [];
  if (v.license) {
    if (!LICENSE.test(v.license))
      throw new AppError('invalid_license', 'A license key starts with si_ and is 46 characters.');
    writes.push(['license', v.license]);
  }
  if (v.brokerUrl) {
    let url: URL;
    try {
      url = new URL(v.brokerUrl);
    } catch {
      throw new AppError('invalid_broker', 'Enter the broker address as a full https:// link.');
    }
    if (url.protocol !== 'https:')
      throw new AppError('invalid_broker', 'The broker address must start with https://.');
    writes.push(['broker_url', url.origin]);
  }
  if (v.adsApp) {
    checkClient(v.adsApp.clientId, v.adsApp.clientSecret);
    writes.push(['ads_client_id', v.adsApp.clientId], ['ads_client_secret', v.adsApp.clientSecret]);
  }
  if (v.spApp) {
    checkClient(v.spApp.clientId, v.spApp.clientSecret);
    if (!APP_ID.test(v.spApp.appId))
      throw new AppError(
        'invalid_app_id',
        'The app ID starts with amzn1.sp.solution. Copy it from Seller Central’s Develop Apps page.',
      );
    writes.push(
      ['sp_client_id', v.spApp.clientId],
      ['sp_client_secret', v.spApp.clientSecret],
      ['sp_app_id', v.spApp.appId],
      ['sp_app_draft', v.spApp.draft ? '1' : '0'],
    );
  }
  if (!writes.length) throw new AppError('invalid_input', 'Nothing to save.');
  for (const [name, value] of writes)
    await run(
      env.DB,
      'INSERT INTO control_settings(name,value_enc,hint,updated_at) VALUES(?,?,?,?) ON CONFLICT(name) DO UPDATE SET value_enc=excluded.value_enc,hint=excluded.hint,updated_at=excluded.updated_at',
      [name, await encrypt(value, env.TOKEN_ENC_KEY), value.slice(-4), now()],
    );
  // A new secret for the same app also reaches the accounts already connected with it.
  for (const app of [v.adsApp, v.spApp])
    if (app)
      await run(
        env.DB,
        'UPDATE control_accounts SET lwa_client_secret_enc=? WHERE lwa_client_id=?',
        [await encrypt(app.clientSecret, env.TOKEN_ENC_KEY), app.clientId],
      );
  return { saved: writes.map(([name]) => name) };
}
const GROUPS: Record<string, Name[]> = {
  license: ['license'],
  broker_url: ['broker_url'],
  ads_app: ['ads_client_id', 'ads_client_secret'],
  sp_app: ['sp_client_id', 'sp_client_secret', 'sp_app_id', 'sp_app_draft'],
};
// Removing app keys stops new connections with that app. Accounts already connected keep their
// own copy of the keys and keep syncing.
export async function removeSetting(env: Env, group: string) {
  const names = GROUPS[group];
  if (!names) throw new AppError('not_found', 'Not found.', 404);
  for (const name of names) await run(env.DB, 'DELETE FROM control_settings WHERE name=?', [name]);
  return { removed: group };
}

// The three keys every install needs. Without them the engine does no work.
export const REQUIRED_KEYS = ['TOKEN_ENC_KEY', 'ADMIN_API_KEY', 'MCP_ACCESS_KEY'] as const;
export const missingKeys = (env: Env) => REQUIRED_KEYS.filter((k) => !env[k]);
