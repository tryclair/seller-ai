import { z } from 'zod';
import type { AccountKind, Env } from '../types';
import { AppError } from '../errors';
import { withSettings } from '../settings';

// Clair keeps the Amazon app secret. This engine keeps its refresh tokens and asks for access tokens.
export async function brokerAccessToken(env: Env, kind: AccountKind, refreshToken: string) {
  // Report runs get the bare Env, so read a license saved on the setup page here.
  env = await withSettings(env);
  if (!env.CLAIR_API_URL || !env.SELLERINFRA_LICENSE)
    throw new AppError(
      'auth_not_configured',
      'Set LWA client fields or a Sellerinfra license.',
      503,
    );
  let response: Response;
  try {
    response = await fetch(`${new URL(env.CLAIR_API_URL).origin}/api/v1/sellerinfra/access-token`, {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + env.SELLERINFRA_LICENSE,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ provider: kind, refreshToken }),
      signal: AbortSignal.timeout(20000),
    });
  } catch (error) {
    throw new AppError(
      'auth_unavailable',
      `Clair could not be reached (${String(error)}). This job can retry.`,
      503,
      true,
    );
  }
  const data = (await response.json().catch(() => ({}))) as { code?: string };
  if (response.status === 401)
    throw new AppError(
      'license_invalid',
      'The Sellerinfra license is not active. Check it with Clair.',
      503,
      true,
      3600,
    );
  if (data.code === 'needs_reauth')
    throw new AppError(
      'needs_reauth',
      'Amazon requires a new token. Connect this account again.',
      400,
    );
  if (!response.ok)
    throw new AppError(
      'auth_unavailable',
      'Clair token service is unavailable. This job can retry.',
      503,
      true,
    );
  const parsed = z
    .object({
      token: z.string().min(1),
      clientId: z.string().min(1),
      expiresIn: z.number().int().positive(),
    })
    .safeParse(data);
  if (!parsed.success)
    throw new AppError('auth_unavailable', 'Clair returned an invalid access token.', 503, true);
  return parsed.data;
}
