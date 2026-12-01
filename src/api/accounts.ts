import { z } from 'zod';
import type { Env } from '../types';
import { batch, one, run, stmt, now } from '../db/client';
import { encrypt } from '../auth/crypto';
import { mint } from '../auth/tokens';
import { adsHost, marketplace, spHost } from '../amazon/marketplaces';
import { AppError } from '../errors';
import { id } from '../util';
import { seedJobs } from '../control/dispatch';
const secrets = z
  .object({
    refreshToken: z.string().min(10).max(8192),
    lwaClientId: z.string().min(1).optional(),
    lwaClientSecret: z.string().min(1).optional(),
  })
  .refine((v) => !!v.lwaClientId === !!v.lwaClientSecret, 'Supply both client fields.');
export const accountInput = z
  .object({
    kind: z.enum(['ads', 'seller', 'vendor']),
    amazonId: z.string().min(1).max(128),
    country: z.string().length(2),
    businessKey: z.string().min(1).max(128),
    name: z.string().max(200).optional(),
    refreshToken: z.string().min(10).max(8192),
    lwaClientId: z.string().min(1).optional(),
    lwaClientSecret: z.string().min(1).optional(),
  })
  .strict();
export async function addAccount(env: Env, body: unknown) {
  const a = accountInput.parse(body);
  secrets.parse(a);
  const market = marketplace(a.country);
  const token = await mint(
    env,
    a.kind,
    a.refreshToken,
    a.lwaClientId ? { clientId: a.lwaClientId, clientSecret: a.lwaClientSecret! } : undefined,
  );
  let timezone = a.kind === 'vendor' ? 'Etc/GMT+8' : market.timezone,
    currency = market.currency;
  if (a.kind === 'ads') {
    const response = await fetch(adsHost(market.region) + '/v2/profiles', {
      headers: {
        authorization: 'Bearer ' + token.token,
        'Amazon-Advertising-API-ClientId': token.clientId,
      },
      signal: AbortSignal.timeout(30000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new AppError('account_check_failed', 'Could not check Ads profile access.', 422);
    }
    const profiles = (await response.json()) as {
      profileId: string | number;
      countryCode: string;
      timezone?: string;
      currencyCode?: string;
    }[];
    const profile = profiles.find(
      (p) => String(p.profileId) === a.amazonId && marketplace(p.countryCode).id === market.id,
    );
    if (!profile)
      throw new AppError('wrong_profile', 'Token does not own this Ads profile and country.', 422);
    timezone = profile.timezone ?? timezone;
    currency = profile.currencyCode ?? currency;
  } else if (a.kind === 'seller') {
    const response = await fetch(spHost(market.region) + '/sellers/v1/marketplaceParticipations', {
      headers: { 'x-amz-access-token': token.token },
      signal: AbortSignal.timeout(30000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new AppError('account_check_failed', 'Could not check seller marketplace access.', 422);
    }
    const data = (await response.json()) as {
      payload?: { marketplace: { id: string }; participation: { isParticipating: boolean } }[];
    };
    if (
      !data.payload?.some((p) => p.marketplace.id === market.id && p.participation.isParticipating)
    )
      throw new AppError('wrong_marketplace', 'Seller is not active in this marketplace.', 422);
  }
  const encrypted = await encrypt(a.refreshToken, env.TOKEN_ENC_KEY),
    clientSecret = a.lwaClientSecret ? await encrypt(a.lwaClientSecret, env.TOKEN_ENC_KEY) : null;
  const db = env.DB,
    scope = [a.kind, a.amazonId, market.id];
  const existing = () =>
    one<{ id: string }>(
      db,
      'SELECT id FROM control_accounts WHERE kind=? AND amazon_id=? AND marketplace_id=?',
      scope,
    );
  let saved = await existing().then((old) => old && { id: old.id, created: false });
  if (!saved) {
    const accountId = id('acct');
    const inserted = await run(
      db,
      `INSERT OR IGNORE INTO control_accounts(id,kind,amazon_id,marketplace_id,business_key,country_code,region,currency_code,source_timezone,name,refresh_token_enc,lwa_client_id,lwa_client_secret_enc,last_mint_ok_at)
   VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        accountId,
        a.kind,
        a.amazonId,
        market.id,
        a.businessKey,
        a.country.toUpperCase(),
        market.region,
        currency,
        timezone,
        a.name ?? null,
        encrypted,
        a.lwaClientId ?? null,
        clientSecret,
        now(),
      ],
    );
    saved = inserted
      ? { id: accountId, created: true }
      : { id: (await existing())!.id, created: false };
  }
  await seedJobs(env);
  return saved;
}
export async function replaceToken(env: Env, accountId: string, body: unknown) {
  const input = secrets.parse(body);
  const current = await one<{ kind: 'ads' | 'seller' | 'vendor' }>(
    env.DB,
    'SELECT kind FROM control_accounts WHERE id=?',
    [accountId],
  );
  if (!current) throw new AppError('unknown_account', 'Account was not found.', 404);
  await mint(
    env,
    current.kind,
    input.refreshToken,
    input.lwaClientId
      ? { clientId: input.lwaClientId, clientSecret: input.lwaClientSecret! }
      : undefined,
  );
  const encrypted = await encrypt(input.refreshToken, env.TOKEN_ENC_KEY),
    clientSecret = input.lwaClientSecret
      ? await encrypt(input.lwaClientSecret, env.TOKEN_ENC_KEY)
      : null;
  const [updated] = await batch<{ id: string; credentials_version: number }>(env.DB, [
    stmt(
      env.DB,
      "UPDATE control_accounts SET refresh_token_enc=?,lwa_client_id=?,lwa_client_secret_enc=?,credentials_version=credentials_version+1,status=CASE WHEN status='paused' THEN status ELSE 'active' END,last_error=NULL,updated_at=? WHERE id=? RETURNING id,credentials_version",
      [encrypted, input.lwaClientId ?? null, clientSecret, now(), accountId],
    ),
    stmt(
      env.DB,
      "UPDATE control_pipeline_state SET blocked_reason=NULL,last_error=NULL,next_due_at=? WHERE account_id=? AND blocked_reason IN ('needs_reauth','account_blocked','authorization_failed','access_denied')",
      [now(), accountId],
    ),
  ]);
  const row = updated!.results[0];
  if (!row) throw new AppError('unknown_account', 'Account was not found.', 404);
  return row;
}
export async function patchAccount(env: Env, accountId: string, body: unknown) {
  const input = z
    .object({
      status: z.enum(['active', 'paused']).optional(),
      name: z.string().max(200).optional(),
      businessKey: z.string().min(1).max(128).optional(),
    })
    .strict()
    .parse(body);
  const a = await one<{ id: string; status: string }>(
    env.DB,
    'SELECT id,status FROM control_accounts WHERE id=?',
    [accountId],
  );
  if (!a) throw new AppError('unknown_account', 'Account was not found.', 404);
  if (a.status === 'needs_reauth' && input.status === 'active')
    throw new AppError('needs_reauth', 'Replace the expired token first.', 409);
  const statements = [
    stmt(
      env.DB,
      'UPDATE control_accounts SET status=coalesce(?,status),name=coalesce(?,name),business_key=coalesce(?,business_key),updated_at=? WHERE id=?',
      [input.status ?? null, input.name ?? null, input.businessKey ?? null, now(), accountId],
    ),
  ];
  if (input.status === 'active')
    statements.push(
      stmt(
        env.DB,
        "UPDATE control_pipeline_state SET next_due_at=?,blocked_reason=CASE WHEN blocked_reason='account_blocked' THEN NULL ELSE blocked_reason END WHERE account_id=?",
        [now(), accountId],
      ),
    );
  await batch(env.DB, statements);
  return { id: accountId, ...input };
}
