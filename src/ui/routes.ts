import { z } from 'zod';
import type { Env } from '../types';
import { AppError, safeError } from '../errors';
import { jsonBody } from '../util';
import { accessConfig, teamState, enableTeam, addTeamEmail, removeTeamEmail, disableTeam } from './team';
import {
  hasSession,
  redeemLink,
  sessionCookie,
  clearCookie,
  endSession,
  signInWithPassword,
} from './auth';
import { settingsView, saveSettings, removeSetting, connectModes } from '../settings';
import { accountsView, dataView, memoryFiles, memoryFile, trendsView } from './views';
import { productsView } from './products';
import {
  startConnect,
  connectState,
  finishConnect,
  connectCallback,
  connectWithToken,
} from './connect';
import {
  listIntegrations,
  saveIntegration,
  removeIntegration,
  withIntegrations,
} from '../integrations';
import { dispatch, seedJobs } from '../control/dispatch';
import { setPaused } from '../control/pause';
import { syncNow } from '../api/requests';
import {
  listChangeSets,
  getChangeSet,
  applyChangeSet,
  discardChangeSet,
  proposeUndo,
  changeSettings,
  saveChangeSettings,
} from '../changes';
import {
  studioSetup,
  listStudioProducts,
  getStudioProduct,
  createStudioRun,
  getStudioRun,
  makeStudioOption,
  saveStudioOption,
  studioImage,
} from '../studio/service';
const COUNTRIES = [
  'IN',
  'US',
  'UK',
  'DE',
  'FR',
  'IT',
  'ES',
  'NL',
  'SE',
  'PL',
  'BE',
  'AE',
  'SA',
  'TR',
  'EG',
  'CA',
  'MX',
  'BR',
  'JP',
  'AU',
  'SG',
];
const headers = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
const json = (body: unknown, status = 200) => Response.json(body, { status, headers });
const PAGE_HEADERS = {
  ...headers,
  'content-security-policy':
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://m.media-amazon.com; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'referrer-policy': 'no-referrer',
};
const landing = (to: string | null) =>
  to && /^(accounts|products|data|memory|connect|integrations|changes|team|settings)$/.test(to) ? '#/' + to : '';
async function asset(env: Env, request: Request, path: string) {
  const response = await env.ASSETS.fetch(new URL(path, request.url));
  const out = new Response(response.body, response);
  for (const [k, v] of Object.entries(PAGE_HEADERS)) out.headers.set(k, v);
  return out;
}
// The setup page: static files, a sign-in link handler, and a small JSON API behind a session.
export async function handleUI(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url),
    path = url.pathname,
    method = request.method;
  try {
    if (method === 'GET' && (path === '/' || path === '/ui' || path === '/ui/'))
      return asset(env, request, '/');
    if (
      method === 'GET' &&
      /^\/ui\/(app\.js|app\.css|logos\/[a-z0-9_-]{1,40}\.(png|svg)|assets\/[A-Za-z0-9_.-]{1,80}\.woff2)$/.test(
        path,
      )
    )
      return asset(env, request, path.slice(3));
    if (method === 'GET' && path === '/ui/signin') {
      const session = await redeemLink(env, url.searchParams.get('t') ?? '');
      return new Response(null, {
        status: 303,
        headers: {
          ...headers,
          location: session ? '/' + landing(url.searchParams.get('to')) : '/?signin=expired',
          ...(session ? { 'set-cookie': sessionCookie(session) } : {}),
        },
      });
    }
    // Amazon returns here after the owner approves their own app. Only a signed-in owner can
    // finish it, and only for a sign-in this install started (the state names it).
    if (method === 'GET' && path === '/ui/connect/callback') {
      if (!(await hasSession(env, request)))
        return new Response(null, { status: 303, headers: { ...headers, location: '/' } });
      return connectCallback(env, url);
    }
    if (!path.startsWith('/ui/api/')) throw new AppError('not_found', 'Page not found.', 404);
    if (method !== 'GET') {
      // A custom header forces a CORS preflight, which other sites cannot pass.
      if (request.headers.get('x-sellerinfra') !== '1')
        throw new AppError('bad_request', 'Request was not sent by the setup page.', 403);
    }
    if (method === 'GET' && path === '/ui/api/signin-options')
      return json({ password: !!env.OWNER_PASSWORD });
    if (method === 'POST' && path === '/ui/api/signin') {
      const body = (await jsonBody(request)) as { password?: unknown } | null;
      const session = await signInWithPassword(env, request, body?.password);
      return new Response(null, {
        status: 204,
        headers: { ...headers, 'set-cookie': sessionCookie(session) },
      });
    }
    if (method === 'POST' && path === '/ui/api/signout') {
      await endSession(env, request);
      return new Response(null, {
        status: 204,
        headers: { ...headers, 'set-cookie': clearCookie() },
      });
    }
    if (!(await hasSession(env, request)))
      throw new AppError('signed_out', 'Ask Claude for a new sign-in link.', 401);
    const api = path.slice('/ui/api'.length);
    if (method === 'GET' && api === '/me')
      return json({
        connect: Object.values(await connectModes(env)).some(Boolean),
        modes: await connectModes(env),
        ownApp: !!(env.LWA_CLIENT_ID && env.LWA_CLIENT_SECRET),
        host: env.HOST ?? 'cloudflare',
        countries: COUNTRIES,
        access: !!(await accessConfig(env)),
      });
    if (method === 'GET' && api === '/accounts') return json(await accountsView(env));
    if (method === 'GET' && api === '/trends') return json(await trendsView(env));
    if (method === 'GET' && api === '/products') return json(await productsView(env, url));
    if (method === 'GET' && api === '/data')
      return json(await dataView(env, url.searchParams.get('accountId') ?? undefined));
    if (method === 'POST' && api === '/sync') {
      const started = await syncNow(env, await jsonBody(request));
      // Claim it now so the page shows it running; the cron would pick it up within a minute.
      await dispatch(env).catch(() => {});
      return json(started, 202);
    }
    if (method === 'POST' && api === '/pause') {
      const body = z.object({ paused: z.boolean() }).strict().parse(await jsonBody(request));
      return json(await setPaused(env.DB, body.paused));
    }
    if (method === 'GET' && api === '/memory')
      return json(await memoryFiles(env, url.searchParams.get('accountId') ?? ''));
    if (method === 'GET' && api === '/memory/file')
      return json(
        await memoryFile(
          env,
          url.searchParams.get('accountId') ?? '',
          url.searchParams.get('name') ?? '',
        ),
      );
    if (method === 'POST' && api === '/connect')
      return json(await startConnect(env, await jsonBody(request), url.origin), 201);
    if (method === 'POST' && api === '/connect/token')
      return json(await connectWithToken(env, await jsonBody(request)), 201);
    const connect = /^\/connect\/([A-Za-z0-9-]{8,80})(\/finish)?$/.exec(api);
    if (connect && method === 'GET' && !connect[2])
      return json(await connectState(env, connect[1]!));
    if (connect && method === 'POST' && connect[2])
      return json(await finishConnect(env, connect[1]!, await jsonBody(request)));
    if (method === 'GET' && api === '/studio') return json(await studioSetup(env));
    if (method === 'GET' && api === '/studio/products')
      return json(await listStudioProducts(env, Object.fromEntries(url.searchParams)));
    const studioProduct = /^\/studio\/products\/([A-Z0-9]{10})$/.exec(api);
    if (studioProduct && method === 'GET')
      return json(
        await getStudioProduct(env, url.searchParams.get('accountId') ?? '', studioProduct[1]!),
      );
    if (method === 'POST' && api === '/studio/runs')
      return json(await createStudioRun(env, await jsonBody(request)), 201);
    const studioRun = /^\/studio\/runs\/(img_[a-z0-9]{1,40})(?:\/options\/([0-9])(\/image|\/save)?)?$/.exec(api);
    if (studioRun && method === 'GET' && !studioRun[2]) return json(await getStudioRun(env, studioRun[1]!));
    if (studioRun && method === 'POST' && studioRun[2] && !studioRun[3])
      return json(await makeStudioOption(env, studioRun[1]!, Number(studioRun[2])));
    if (studioRun && method === 'POST' && studioRun[3] === '/save')
      return json(await saveStudioOption(env, studioRun[1]!, Number(studioRun[2]), await jsonBody(request)));
    if (studioRun && method === 'GET' && studioRun[3] === '/image')
      return studioImage(env, studioRun[1]!, Number(studioRun[2]), url.searchParams.get('download') === '1');
    if (method === 'GET' && api === '/changes') return json(await listChangeSets(env));
    if (method === 'GET' && api === '/change-settings') return json(await changeSettings(env));
    if (method === 'POST' && api === '/change-settings')
      return json(await saveChangeSettings(env, await jsonBody(request)));
    const change = /^\/changes\/(chg_[a-z0-9]{1,40})(\/(approve|discard|undo))?$/.exec(api);
    if (change && method === 'GET' && !change[2]) return json(await getChangeSet(env, change[1]!));
    if (change && method === 'POST' && change[3] === 'approve') {
      // An empty body approves the whole set; { items: [0, 2] } approves only those changes.
      const only = (await request.clone().text()).trim()
        ? (await jsonBody(request)).items
        : undefined;
      return json(await applyChangeSet(env, change[1]!, 'setup page', only));
    }
    if (change && method === 'POST' && change[3] === 'discard')
      return json(await discardChangeSet(env, change[1]!, 'setup page'));
    if (change && method === 'POST' && change[3] === 'undo')
      return json(await proposeUndo(env, change[1]!, 'setup page'), 201);
    if (method === 'GET' && api === '/integrations') return json(await listIntegrations(env));
    const integration = /^\/integrations\/([a-z0-9_]{2,30})$/.exec(api);
    if (integration && method === 'POST') {
      const saved = await saveIntegration(env, integration[1]!, await jsonBody(request));
      // A new Keepa key turns its report on now rather than at the next minute.
      await seedJobs(await withIntegrations(env));
      return json(saved);
    }
    if (integration && method === 'DELETE')
      return json(await removeIntegration(env, integration[1]!));
    if (method === 'GET' && api === '/settings') return json(await settingsView(env, url.origin));
    if (method === 'POST' && api === '/settings')
      return json(await saveSettings(env, await jsonBody(request)));
    const setting = /^\/settings\/(license|broker_url|ads_app|sp_app)$/.exec(api);
    if (setting && method === 'DELETE') return json(await removeSetting(env, setting[1]!));
    if (method === 'POST' && api === '/settings/mcp-key') return json({ key: env.MCP_ACCESS_KEY });
    if (method === 'GET' && api === '/team') return json(await teamState(env));
    if (method === 'POST' && api === '/team/enable')
      return json(
        await enableTeam(env, new URL(env.PUBLIC_URL ?? url.origin).host, await jsonBody(request)),
      );
    if (method === 'POST' && api === '/team/add')
      return json(await addTeamEmail(env, await jsonBody(request)));
    if (method === 'POST' && api === '/team/remove')
      return json(await removeTeamEmail(env, await jsonBody(request)));
    if (method === 'POST' && api === '/team/disable') return json(await disableTeam(env));
    throw new AppError('not_found', 'Not found.', 404);
  } catch (error) {
    if (error instanceof z.ZodError)
      return json(
        { error: { code: 'invalid_input', message: 'Check the fields and try again.' } },
        400,
      );
    return json({ error: safeError(error) }, error instanceof AppError ? error.status : 500);
  }
}
