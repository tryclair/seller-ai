import type { AccountKind, Env } from '../types';
import { one, run, now } from '../db/client';
import { decrypt } from './crypto';
import { mintAccessToken } from '../amazon/lwa';
import { AppError } from '../errors';
import { brokerAccessToken } from './clair';
// A local LWA app pair mints directly. Otherwise Clair exchanges the refresh token under the license.
export async function mint(
  env: Env,
  kind: AccountKind,
  refreshToken: string,
  lwa?: { clientId: string; clientSecret: string },
) {
  if (lwa) return mintAccessToken(lwa.clientId, lwa.clientSecret, refreshToken);
  if (env.LWA_CLIENT_ID && env.LWA_CLIENT_SECRET)
    return mintAccessToken(env.LWA_CLIENT_ID, env.LWA_CLIENT_SECRET, refreshToken);
  return brokerAccessToken(env, kind, refreshToken);
}
export async function accessToken(env: Env, accountId: string, force = false): Promise<string> {
  return (await accessCredentials(env, accountId, force)).token;
}
export async function accessCredentials(
  env: Env,
  accountId: string,
  force = false,
): Promise<{ token: string; clientId: string }> {
  const a = await one(env.DB, 'SELECT * FROM control_accounts WHERE id=?', [accountId]);
  if (!a || a.status !== 'active')
    throw new AppError('account_blocked', 'Account is paused or needs a token.', 409);
  const key = `access:${a.id}:${a.credentials_version}`;
  const cached = force
    ? null
    : await env.TOKENS.get<{ token: string; clientId?: string; expiresAt: number }>(key, 'json');
  const cachedClientId =
    cached?.clientId ?? (a.lwa_client_id as string | null) ?? env.LWA_CLIENT_ID;
  if (cached && cachedClientId && cached.expiresAt > Date.now() + 60000)
    return { token: cached.token, clientId: cachedClientId };
  try {
    if (!a.refresh_token_enc)
      throw new AppError(
        'needs_reauth',
        'This account has no Amazon token. Connect it again.',
        400,
      );
    const result = await mint(
      env,
      a.kind as AccountKind,
      await decrypt(String(a.refresh_token_enc), env.TOKEN_ENC_KEY),
      a.lwa_client_id && a.lwa_client_secret_enc
        ? {
            clientId: String(a.lwa_client_id),
            clientSecret: await decrypt(String(a.lwa_client_secret_enc), env.TOKEN_ENC_KEY),
          }
        : undefined,
    );
    const ttl = Math.max(60, Math.min(3300, result.expiresIn - 60));
    await env.TOKENS.put(
      key,
      JSON.stringify({
        token: result.token,
        clientId: result.clientId,
        expiresAt: Date.now() + ttl * 1000,
      }),
      { expirationTtl: ttl },
    );
    await run(
      env.DB,
      'UPDATE control_accounts SET last_mint_ok_at=? WHERE id=? AND credentials_version=?',
      [now(), a.id, a.credentials_version],
    );
    return { token: result.token, clientId: result.clientId };
  } catch (error) {
    if (error instanceof AppError && error.code === 'needs_reauth')
      await run(
        env.DB,
        "UPDATE control_accounts SET status='needs_reauth',last_error='Amazon requires a new token' WHERE id=? AND credentials_version=?",
        [a.id, a.credentials_version],
      );
    throw error;
  }
}
