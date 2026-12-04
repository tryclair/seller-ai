import type { Env } from '../types';
import { one, run, now } from '../db/client';
import { sha256, clientIp } from '../util';
import { AppError } from '../errors';
import { equalSecret } from '../auth/crypto';
import { apiPermit } from '../control/limits';
import { accessUser } from './access';
// The setup page signs in with one-time links. A link becomes a 90-day browser session.
// When Cloudflare Access guards the page, its email login counts as a session too.
export const COOKIE = '__Host-si_session';
const LINK_MS = 15 * 60 * 1000,
  SESSION_MS = 90 * 24 * 3600 * 1000;
const secret = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
};
const later = (ms: number) => new Date(Date.now() + ms).toISOString();
export async function signInLink(env: Env, origin: string, to?: string) {
  const token = secret();
  await run(env.DB, "INSERT INTO control_ui_tokens(hash,kind,expires_at) VALUES(?,'link',?)", [
    await sha256(token),
    later(LINK_MS),
  ]);
  return { url: `${origin}/ui/signin?t=${token}${to ? '&to=' + to : ''}`, expiresInMinutes: 15 };
}
// Uses up the link and returns a new session secret, or null when the link is unknown or old.
export async function redeemLink(env: Env, token: string) {
  if (!token || token.length > 100) return null;
  const used = await run(
    env.DB,
    "DELETE FROM control_ui_tokens WHERE hash=? AND kind='link' AND expires_at>?",
    [await sha256(token), now()],
  );
  if (!used) return null;
  return createSession(env);
}
async function createSession(env: Env) {
  const session = secret();
  await run(env.DB, "INSERT INTO control_ui_tokens(hash,kind,expires_at) VALUES(?,'session',?)", [
    await sha256(session),
    later(SESSION_MS),
  ]);
  return session;
}
// The owner password opens the same 90-day session as a link. Off when OWNER_PASSWORD is unset.
export async function signInWithPassword(env: Env, request: Request, password: unknown) {
  if (!env.OWNER_PASSWORD) throw new AppError('not_found', 'Not found.', 404);
  const wait = await apiPermit(env.DB, 'owner-password', clientIp(request), 3000);
  if (wait) throw new AppError('login_wait', 'Wait a few seconds and try again.', 429);
  if (
    typeof password !== 'string' ||
    password.length > 256 ||
    !(await equalSecret(password, env.OWNER_PASSWORD))
  )
    throw new AppError('wrong_password', 'That password is not right.', 401);
  return createSession(env);
}
export function cookieValue(request: Request) {
  const match = new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`).exec(
    request.headers.get('cookie') ?? '',
  );
  return match?.[1];
}
export async function hasSession(env: Env, request: Request) {
  if (await accessUser(env, request)) return true;
  const value = cookieValue(request);
  if (!value || value.length > 100) return false;
  return !!(await one(
    env.DB,
    "SELECT 1 FROM control_ui_tokens WHERE hash=? AND kind='session' AND expires_at>?",
    [await sha256(value), now()],
  ));
}
export async function endSession(env: Env, request: Request) {
  const value = cookieValue(request);
  if (value)
    await run(env.DB, "DELETE FROM control_ui_tokens WHERE hash=? AND kind='session'", [
      await sha256(value),
    ]);
}
export const sessionCookie = (value: string) =>
  `${COOKIE}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${SESSION_MS / 1000}`;
export const clearCookie = () => `${COOKIE}=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0`;
