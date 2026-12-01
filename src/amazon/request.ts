import type { Account, Env, Run } from '../types';
import { assertClaim } from '../db/control';
import { apiPermit } from '../control/limits';
import { accessToken, accessCredentials } from '../auth/tokens';
import { AppError } from '../errors';
export async function amazonRequest(
  env: Env,
  a: Account,
  // A report run holds a claim that must still be current. Changes approved by the user have no run.
  r: Run | null,
  provider: 'ads' | 'sp',
  operation: string,
  url: string,
  init: RequestInit = {},
  force = false,
): Promise<Response> {
  if (r) await assertClaim(env.DB, r);
  const wait = await apiPermit(
    env.DB,
    `${a.lwa_client_id ?? env.LWA_CLIENT_ID}:${a.amazon_id}:${a.region}`,
    `${provider}:${operation}`,
    provider === 'sp' && operation === 'createReport' ? 110000 : 1000,
  );
  if (wait) throw new AppError('rate_wait', 'API budget is busy.', 429, true, wait);
  const auth = await accessCredentials(env, a.id, force),
    token = auth.token,
    headers = new Headers(init.headers);
  headers.set('content-type', headers.get('content-type') ?? 'application/json');
  if (provider === 'ads') {
    headers.set('authorization', 'Bearer ' + token);
    headers.set('Amazon-Advertising-API-ClientId', auth.clientId);
    headers.set('Amazon-Advertising-API-Scope', a.amazon_id);
  } else headers.set('x-amz-access-token', token);
  const response = await fetch(url, { ...init, headers, signal: AbortSignal.timeout(60000) });
  if (response.status === 401 && !force) {
    await response.body?.cancel();
    await accessToken(env, a.id, true);
    throw new AppError(
      'token_refreshed',
      'Access token was refreshed. Retry after the API wait.',
      401,
      true,
      2,
    );
  }
  if (response.status === 425 && provider === 'ads') return response;
  if (!response.ok) {
    const retry = response.status === 429 || response.status >= 500,
      code =
        response.status === 403
          ? 'access_denied'
          : response.status === 401
            ? 'authorization_failed'
            : 'amazon_failed';
    const after = Number(response.headers.get('retry-after') ?? 60);
    await response.body?.cancel();
    throw new AppError(
      code,
      `Amazon ${operation} failed with status ${response.status}.`,
      response.status,
      retry,
      Number.isFinite(after) ? Math.max(after, 1) : 60,
    );
  }
  return response;
}
