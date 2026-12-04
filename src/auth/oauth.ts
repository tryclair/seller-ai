import OAuthProvider, {
  type OAuthHelpers,
  type AuthRequest,
} from '@cloudflare/workers-oauth-provider';
import type { Env } from '../types';
import { equalSecret } from './crypto';
import { consentCSP } from './consent';
import { handleHTTP } from '../api/http';
import { mcpFetch } from '../mcp/server';
import { AppError, safeError } from '../errors';
import { apiPermit } from '../control/limits';
import { id, boundedText, clientIp } from '../util';
type OAuthEnv = Env & { OAUTH_PROVIDER: OAuthHelpers };
const escapeHTML = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );
export async function authorize(request: Request, env: OAuthEnv): Promise<Response> {
  try {
    if (!env.MCP_ACCESS_KEY) throw new AppError('key_unset', 'The access key is not set.', 503);
    if (request.method === 'GET') {
      const authRequest = await env.OAUTH_PROVIDER.parseAuthRequest(request),
        nonce = id('consent');
      await env.OAUTH_KV.put('consent:' + nonce, JSON.stringify(authRequest), {
        expirationTtl: 600,
      });
      return new Response(
        `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Sellerinfra access</title><style>body{font:18px system-ui;max-width:28rem;margin:8vh auto;padding:24px}input,button{display:block;margin:12px 0;padding:12px;box-sizing:border-box;width:100%;font:inherit}</style><h1>Allow read access</h1><p>This app wants to read your report data. Paste the access key from your setup to allow it.</p><p>App: ${escapeHTML(authRequest.clientId)}</p><form method="post" action="/authorize"><input type="hidden" name="nonce" value="${nonce}"><label>Access key<input name="key" type="password" required autocomplete="off"></label><button>Allow read access</button></form></html>`,
        {
          headers: {
            'content-type': 'text/html;charset=utf-8',
            'cache-control': 'no-store',
            'content-security-policy': consentCSP(authRequest.redirectUri),
            'set-cookie': `__Host-si-consent=${nonce}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=600`,
          },
        },
      );
    }
    if (request.method !== 'POST')
      throw new AppError('method_not_allowed', 'Use GET or POST.', 405);
    if (request.headers.get('origin') !== new URL(request.url).origin)
      throw new AppError('bad_origin', 'Login origin does not match.', 403);
    const raw = await boundedText(request, 16384);
    if (raw.length > 16384) throw new AppError('body_too_large', 'Login form is too large.', 413);
    const form = new URLSearchParams(raw),
      nonce = form.get('nonce') ?? '',
      cookie = /__Host-si-consent=([^;]+)/.exec(request.headers.get('cookie') ?? '')?.[1] ?? '';
    if (!nonce || !(await equalSecret(cookie, nonce)))
      throw new AppError('bad_consent', 'Open the access link again.', 403);
    const authRequest = await env.OAUTH_KV.get<AuthRequest>('consent:' + nonce, 'json');
    if (!authRequest) throw new AppError('expired_consent', 'Open the access link again.', 403);
    const wait = await apiPermit(env.DB, 'owner-login', clientIp(request), 3000);
    if (wait) throw new AppError('login_wait', 'Wait a few seconds and try again.', 429);
    const key = (form.get('key') ?? '').trim();
    if (key.length > 256 || !(await equalSecret(key, env.MCP_ACCESS_KEY)))
      throw new AppError('bad_login', 'The access key is wrong.', 401);
    await env.OAUTH_KV.delete('consent:' + nonce);
    const result = await env.OAUTH_PROVIDER.completeAuthorization({
      request: authRequest,
      userId: 'owner',
      metadata: { label: 'Sellerinfra owner' },
      scope: ['read'],
      props: { role: 'owner' },
    });
    return new Response(null, {
      status: 302,
      headers: {
        location: result.redirectTo,
        'cache-control': 'no-store',
        'set-cookie': '__Host-si-consent=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0',
      },
    });
  } catch (error) {
    return Response.json(
      { error: safeError(error) },
      { status: error instanceof AppError ? error.status : 400 },
    );
  }
}
// Claude stays connected for 90 days from sign-in; refreshing does not extend it.
export const REFRESH_TOKEN_TTL = 90 * 24 * 3600;
export function provider(env: Env, origin: string) {
  return new OAuthProvider<OAuthEnv>({
    apiRoute: '/mcp',
    apiHandler: { fetch: mcpFetch },
    defaultHandler: {
      fetch: (request, e, ctx) =>
        new URL(request.url).pathname === '/authorize'
          ? authorize(request, e)
          : handleHTTP(request, e, ctx),
    },
    authorizeEndpoint: '/authorize',
    tokenEndpoint: '/token',
    clientRegistrationEndpoint: '/register',
    scopesSupported: ['read'],
    requiredScopes: ['read'],
    resourceMetadata: {
      resource: (env.PUBLIC_URL ?? origin) + '/mcp',
      resource_name: 'Sellerinfra reports',
    },
    accessTokenTTL: 3600,
    refreshTokenTTL: REFRESH_TOKEN_TTL,
  });
}
