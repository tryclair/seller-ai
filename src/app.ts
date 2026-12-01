import type { Env } from './types';
import type { Background } from './platform/types';
import { provider } from './auth/oauth';
import { equalSecret } from './auth/crypto';
import { mcpFetch } from './mcp/server';
import { scheduled } from './scheduled';
import { handleUI } from './ui/routes';
import { withIntegrations } from './integrations';
import { withSettings, missingKeys } from './settings';
import { log } from './util';

// The request and timer handlers, shared by every host. src/index.ts (Cloudflare) and
// src/node.ts (Node) only build Env and call these.
const notReady = () =>
  new Response(
    '<!doctype html><meta charset="utf-8"><title>Setup is not finished</title><body style="font:18px system-ui;max-width:32rem;margin:10vh auto;padding:24px"><h1>Setup is not finished</h1><p>This install is missing one of its keys. Run the deploy again, or check the install guide.</p>',
    {
      status: 503,
      headers: { 'content-type': 'text/html;charset=utf-8', 'cache-control': 'no-store' },
    },
  );
let warned = false;
function ready(env: Env) {
  const missing = missingKeys(env);
  if (missing.length && !warned) {
    warned = true;
    log('setup.incomplete', { missing: missing.join(',') });
  }
  return !missing.length;
}
export async function handleFetch(request: Request, env: Env, ctx: Background): Promise<Response> {
  const url = new URL(request.url);
  if (!ready(env)) return notReady();
  env = await withSettings(env);
  if (url.pathname === '/' || url.pathname === '/ui' || url.pathname.startsWith('/ui/'))
    return handleUI(request, env);
  env = await withIntegrations(env);
  // The access key opens the MCP server directly. OAuth remains for apps that need a login page.
  if (
    url.pathname === '/mcp' &&
    env.MCP_ACCESS_KEY &&
    (await equalSecret(request.headers.get('authorization') ?? '', 'Bearer ' + env.MCP_ACCESS_KEY))
  )
    return mcpFetch(request, env, {
      waitUntil: (p) => ctx.waitUntil(p),
      auth: { scope: ['read'] },
    });
  return provider(env, url.origin).fetch(request, env as never, ctx as never);
}
export async function handleScheduled(env: Env) {
  if (!ready(env)) return;
  await scheduled(await withIntegrations(await withSettings(env)));
}
