import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { env as bindings } from 'cloudflare:test';
import { fakeEnv, resetDB } from '../helpers';
import { all, one } from '../../src/db/client';
import { saveSettings, withSettings } from '../../src/settings';
import { brokerAccessToken } from '../../src/auth/clair';
import { handleFetch, handleScheduled } from '../../src/app';
import { signInLink } from '../../src/ui/auth';
import type { Env } from '../../src/types';

// First run without an installer: settings saved on the setup page, the owner password, and the
// "setup is not finished" guard. Runs on both hosts.
const LICENSE = 'si_' + 'p'.repeat(43),
  INSTALL_LICENSE = 'si_' + 'i'.repeat(43);
const bg = { waitUntil: () => {} };
let env: Env;
beforeEach(async () => {
  env = { ...fakeEnv(bindings.DB), MCP_ACCESS_KEY: 'mcp-test' } as Env;
  await resetDB(env);
});
afterEach(() => vi.unstubAllGlobals());

describe('settings saved on the setup page', () => {
  it('sends a saved license to the broker, and it wins over the install secret', async () => {
    await saveSettings(env, { license: LICENSE });
    let auth = '',
      url = '';
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      url = String(input);
      auth = new Headers(init?.headers).get('authorization') ?? '';
      return Response.json({ token: 'access', clientId: 'client', expiresIn: 3600 });
    });
    await brokerAccessToken({ ...env, SELLERINFRA_LICENSE: INSTALL_LICENSE }, 'ads', 'refresh');
    expect(auth).toBe('Bearer ' + LICENSE);
    expect(url).toBe('https://api.tryclair.com/api/v1/sellerinfra/access-token');
    const merged = await withSettings(env);
    expect(merged.SELLERINFRA_LICENSE).toBe(LICENSE);
  });
  it('refuses a malformed license or a plain-http broker', async () => {
    await expect(saveSettings(env, { license: 'si_short' })).rejects.toMatchObject({
      code: 'invalid_license',
    });
    await expect(saveSettings(env, { brokerUrl: 'http://broker.test' })).rejects.toMatchObject({
      code: 'invalid_broker',
    });
  });
  it('stores the license encrypted', async () => {
    await saveSettings(env, { license: LICENSE });
    const rows = await all<{ value_enc: string; hint: string }>(
      env.DB,
      'SELECT * FROM control_settings',
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.value_enc).not.toContain('pppp');
    expect(rows[0]!.hint).toBe('pppp');
  });
});

describe('owner password sign-in', () => {
  const signIn = (e: Env, password: string, ip = '203.0.113.5') =>
    handleFetch(
      new Request('https://seller.test/ui/api/signin', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-sellerinfra': '1',
          'cf-connecting-ip': ip,
        },
        body: JSON.stringify({ password }),
      }),
      e,
      bg,
    );
  it('opens a session with the right password and refuses a wrong one', async () => {
    const e = { ...env, OWNER_PASSWORD: 'right password' };
    expect((await signIn(e, 'nope', '203.0.113.1')).status).toBe(401);
    const ok = await signIn(e, 'right password', '203.0.113.2');
    expect(ok.status).toBe(204);
    const cookie = ok.headers.get('set-cookie')!.split(';')[0]!;
    const me = await handleFetch(
      new Request('https://seller.test/ui/api/me', { headers: { cookie } }),
      e,
      bg,
    );
    expect(me.status).toBe(200);
  });
  it('makes a quick second try wait', async () => {
    const e = { ...env, OWNER_PASSWORD: 'right password' };
    expect((await signIn(e, 'nope')).status).toBe(401);
    const again = await signIn(e, 'right password');
    expect(again.status).toBe(429);
  });
  it('is off without OWNER_PASSWORD, and the one-time link still works', async () => {
    expect((await signIn(env, 'anything')).status).toBe(404);
    const options = await handleFetch(
      new Request('https://seller.test/ui/api/signin-options'),
      env,
      bg,
    );
    expect(await options.json()).toEqual({ password: false });
    const { url } = await signInLink(env, 'https://seller.test');
    const link = await handleFetch(new Request(url), env, bg);
    expect(link.status).toBe(303);
    expect(link.headers.get('set-cookie')).toContain('__Host-si_session=');
  });
});

describe('setup is not finished', () => {
  it('answers 503 and the timer starts nothing when a key is missing', async () => {
    const e = { ...env, TOKEN_ENC_KEY: '' } as Env;
    const page = await handleFetch(new Request('https://seller.test/'), e, bg);
    expect(page.status).toBe(503);
    expect(await page.text()).toContain('Setup is not finished');
    const create = vi.fn();
    await handleScheduled({ ...e, REPORT_RUN: { create, get: create } } as unknown as Env);
    expect(create).not.toHaveBeenCalled();
    expect(await one(e.DB, 'SELECT count(*) AS n FROM control_pipeline_state')).toEqual({ n: 0 });
  });
});
