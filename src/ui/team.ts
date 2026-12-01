import { z } from 'zod';
import type { Env } from '../types';
import { AppError } from '../errors';
import { one, run, now } from '../db/client';
import { encrypt, decrypt } from '../auth/crypto';
// Email login for the setup page. Cloudflare Access sends a one-time code to each allowed email.
// The user makes one Cloudflare key from a pre-filled page; the engine sets up the rest with it.
const API = 'https://api.cloudflare.com/client/v4';
// The MCP server, its OAuth pages, and the admin API have their own keys and must stay open.
export const OPEN_PATHS = ['mcp', 'authorize', 'token', 'register', '.well-known', 'api', 'health'];
const SESSION = '720h';
export const KEY_PAGE =
  'https://dash.cloudflare.com/?to=/:account/api-tokens&name=Sellerinfra%20email%20login&permissionGroupKeys=' +
  encodeURIComponent(
    JSON.stringify([
      { key: 'access', type: 'edit' },
      { key: 'access_acct', type: 'edit' },
    ]),
  );
export const SIGNUP_PAGE = 'https://one.dash.cloudflare.com/';
interface Row {
  account_id: string;
  team_domain: string;
  host: string;
  token_enc: string;
  emails: string;
  aud: string | null;
  app_id: string | null;
  open_app_id: string | null;
  policy_id: string | null;
  open_policy_id: string | null;
}
const email = z.string().trim().toLowerCase().email().max(254);
const reply = z.object({
  success: z.boolean().optional(),
  result: z.unknown().optional(),
});
async function cf<T>(token: string, method: string, path: string, body?: unknown) {
  let response: Response;
  try {
    response = await fetch(API + path, {
      method,
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new AppError('cloudflare_unreachable', 'Could not reach Cloudflare. Try again.', 502, true);
  }
  const data = reply.safeParse(await response.json().catch(() => ({})));
  if (response.status === 401 || response.status === 403)
    throw new AppError(
      'cloudflare_key',
      'Cloudflare did not accept the key. Make a new one with the button and paste it.',
      400,
    );
  if (response.status === 404) return undefined;
  if (!response.ok || !data.success || data.data.success === false)
    throw new AppError('cloudflare_failed', 'Cloudflare did not finish the change. Try again.', 502, true);
  return data.data.result as T;
}
const saved = (env: Env) =>
  one<Row>(env.DB, 'SELECT * FROM control_access WHERE id=1').then((r) => r ?? undefined);
// The Access settings the login check needs, once the login app exists.
export async function accessConfig(env: Env) {
  const row = await saved(env);
  return row?.aud ? { teamDomain: row.team_domain, aud: row.aud } : undefined;
}
const emails = (row: Row) => JSON.parse(row.emails) as string[];
export async function teamState(env: Env) {
  const row = await saved(env);
  return row?.aud
    ? { on: true as const, emails: emails(row), teamDomain: row.team_domain }
    : { on: false as const, keyPage: KEY_PAGE, signupPage: SIGNUP_PAGE };
}
type Named = { id: string; name?: string; domain?: string };
async function findOrCreate(
  token: string,
  list: string,
  match: (item: Named) => boolean,
  body: unknown,
): Promise<Named> {
  const items = (await cf<Named[]>(token, 'GET', list)) ?? [];
  const found = items.find(match);
  if (found) {
    await cf(token, 'PUT', `${list}/${found.id}`, body);
    return found;
  }
  const made = await cf<Named>(token, 'POST', list, body);
  if (!made) throw new AppError('cloudflare_failed', 'Cloudflare did not finish the change. Try again.', 502, true);
  return made;
}
const teamPolicy = (list: string[]) => ({
  name: 'Sellerinfra team',
  decision: 'allow',
  include: list.map((e) => ({ email: { email: e } })),
  session_duration: SESSION,
});
// Turns the email login on with the user's Cloudflare key. Safe to run again after a failure.
export async function enableTeam(env: Env, host: string, body: unknown) {
  const input = z
    .object({ email, key: z.string().trim().min(20).max(200) })
    .parse(body);
  const token = input.key;
  const accounts = (await cf<{ id: string }[]>(token, 'GET', '/accounts')) ?? [];
  if (accounts.length !== 1)
    throw new AppError(
      'cloudflare_key',
      'Make the key from the button on this page, so it belongs to one Cloudflare account.',
      400,
    );
  const account = accounts[0]!.id;
  const base = `/accounts/${account}/access`;
  const org = await cf<{ auth_domain?: string }>(token, 'GET', base + '/organizations');
  if (!org?.auth_domain)
    throw new AppError(
      'zero_trust_missing',
      'Sign up for Cloudflare Zero Trust first (step 1), then try again.',
      409,
    );
  const old = await saved(env);
  const list = [...new Set([input.email, ...(old ? emails(old) : [])])];
  await run(
    env.DB,
    `INSERT INTO control_access(id,account_id,team_domain,host,token_enc,emails,updated_at) VALUES(1,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET account_id=excluded.account_id,team_domain=excluded.team_domain,
    host=excluded.host,token_enc=excluded.token_enc,emails=excluded.emails,updated_at=excluded.updated_at`,
    [account, org.auth_domain, host, await encrypt(token, env.TOKEN_ENC_KEY), JSON.stringify(list), now()],
  );
  const idps = (await cf<{ id: string; type: string }[]>(token, 'GET', base + '/identity_providers')) ?? [];
  const pin =
    idps.find((p) => p.type === 'onetimepin') ??
    (await cf<{ id: string }>(token, 'POST', base + '/identity_providers', {
      name: 'One-time PIN',
      type: 'onetimepin',
      config: {},
    }))!;
  // The open paths go first, so Claude keeps working even if a later step fails.
  const openPolicy = await findOrCreate(token, base + '/policies', (p) => p.name === 'Sellerinfra open paths', {
    name: 'Sellerinfra open paths',
    decision: 'bypass',
    include: [{ everyone: {} }],
  });
  const openApp = await findOrCreate(token, base + '/apps', (a) => a.domain === `${host}/mcp`, {
    name: 'Sellerinfra (Claude and API)',
    type: 'self_hosted',
    domain: `${host}/mcp`,
    destinations: OPEN_PATHS.map((p) => ({ type: 'public', uri: `${host}/${p}` })),
    app_launcher_visible: false,
    policies: [{ id: openPolicy.id, precedence: 1 }],
  });
  const policy = await findOrCreate(
    token,
    base + '/policies',
    (p) => p.name === 'Sellerinfra team',
    teamPolicy(list),
  );
  const app = await findOrCreate(token, base + '/apps', (a) => a.domain === host, {
    name: 'Sellerinfra setup page',
    type: 'self_hosted',
    domain: host,
    destinations: [{ type: 'public', uri: host }],
    session_duration: SESSION,
    allowed_idps: [pin.id],
    auto_redirect_to_identity: true,
    app_launcher_visible: false,
    policies: [{ id: policy.id, precedence: 1 }],
  });
  const full = await cf<{ aud?: string }>(token, 'GET', `${base}/apps/${app.id}`);
  if (!full?.aud)
    throw new AppError('cloudflare_failed', 'Cloudflare did not finish the change. Try again.', 502, true);
  await run(
    env.DB,
    'UPDATE control_access SET aud=?,app_id=?,open_app_id=?,policy_id=?,open_policy_id=?,updated_at=? WHERE id=1',
    [full.aud, app.id, openApp.id, policy.id, openPolicy.id, now()],
  );
  return teamState(env);
}
async function ready(env: Env) {
  const row = await saved(env);
  if (!row?.aud || !row.policy_id)
    throw new AppError('team_off', 'Email login is off. Turn it on from the Team page first.', 409);
  return { row, token: await decrypt(row.token_enc, env.TOKEN_ENC_KEY) };
}
async function saveEmails(env: Env, row: Row, token: string, list: string[]) {
  await cf(token, 'PUT', `/accounts/${row.account_id}/access/policies/${row.policy_id}`, teamPolicy(list));
  await run(env.DB, 'UPDATE control_access SET emails=?,updated_at=? WHERE id=1', [
    JSON.stringify(list),
    now(),
  ]);
}
export async function addTeamEmail(env: Env, body: unknown) {
  const added = z.object({ email }).parse(body).email;
  const { row, token } = await ready(env);
  const list = emails(row);
  if (list.includes(added)) return teamState(env);
  if (list.length >= 200) throw new AppError('team_full', 'The team list is full.', 409);
  await saveEmails(env, row, token, [...list, added]);
  return teamState(env);
}
export async function removeTeamEmail(env: Env, body: unknown) {
  const removed = z.object({ email }).parse(body).email;
  const { row, token } = await ready(env);
  const list = emails(row).filter((e) => e !== removed);
  if (list.length === emails(row).length) return teamState(env);
  if (!list.length)
    throw new AppError('team_last', 'Keep at least one email, or nobody can open the page.', 409);
  await saveEmails(env, row, token, list);
  // Ends the person's open Access session too, not only new sign-ins.
  await cf(token, 'POST', `/accounts/${row.account_id}/access/organizations/revoke_user`, {
    email: removed,
  });
  return teamState(env);
}
// Turns the email login off. Sign-in links work alone again.
export async function disableTeam(env: Env) {
  const { row, token } = await ready(env);
  const base = `/accounts/${row.account_id}/access`;
  for (const [kind, id] of [
    ['apps', row.app_id],
    ['apps', row.open_app_id],
    ['policies', row.policy_id],
    ['policies', row.open_policy_id],
  ] as const)
    if (id) await cf(token, 'DELETE', `${base}/${kind}/${id}`);
  await run(env.DB, 'DELETE FROM control_access WHERE id=1');
  return teamState(env);
}
