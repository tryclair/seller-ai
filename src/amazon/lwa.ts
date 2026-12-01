import { AppError } from '../errors';
export async function mintAccessToken(
  clientId: string | undefined,
  clientSecret: string | undefined,
  refreshToken: string,
) {
  if (!clientId || !clientSecret || !refreshToken)
    throw new AppError(
      'auth_not_configured',
      'Connect Amazon through Clair or supply both LWA client fields.',
      503,
    );
  const response = await fetch('https://api.amazon.com/auth/o2/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
    }),
    signal: AbortSignal.timeout(30000),
  });
  const data = (await response.json()) as {
    access_token?: string;
    expires_in?: number;
    error?: string;
  };
  if (data.error === 'invalid_grant')
    throw new AppError('needs_reauth', 'Amazon requires a new refresh token.', 400);
  if (!response.ok || !data.access_token)
    throw new AppError(
      'token_failed',
      'Amazon access token request failed.',
      502,
      response.status >= 500 || response.status === 429,
    );
  return { clientId, token: data.access_token, expiresIn: data.expires_in ?? 3600 };
}
