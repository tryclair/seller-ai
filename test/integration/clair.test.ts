import { afterEach, describe, expect, it, vi } from 'vitest';
import { env as bindings } from 'cloudflare:test';
import { fakeEnv, resetDB, sampleAccount } from '../helpers';
import { accessCredentials } from '../../src/auth/tokens';
import { encrypt } from '../../src/auth/crypto';
import { one, run } from '../../src/db/client';
afterEach(() => vi.unstubAllGlobals());
describe('license broker tokens', () => {
  it('exchanges the stored refresh token through Clair, caches it, and marks revoked accounts', async () => {
    const env = fakeEnv(bindings.DB),
      license = 'si_' + 'k'.repeat(43);
    await resetDB(env);
    Object.assign(env, { CLAIR_API_URL: 'https://api.tryclair.com', SELLERINFRA_LICENSE: license });
    const cache = new Map<string, string>();
    env.TOKENS = {
      get: async (key: string, type?: string) => {
        const value = cache.get(key);
        return value ? (type === 'json' ? JSON.parse(value) : value) : null;
      },
      put: async (key: string, value: string) => {
        cache.set(key, value);
      },
    } as unknown as KVNamespace;
    await run(
      env.DB,
      "INSERT INTO control_accounts(id,kind,amazon_id,marketplace_id,business_key,country_code,region,currency_code,source_timezone,refresh_token_enc) VALUES(?,'ads',?,'ATVPDKIKX0DER','test','US','NA','USD','America/Los_Angeles',?)",
      [sampleAccount.id, sampleAccount.id, await encrypt('refresh-secret', env.TOKEN_ENC_KEY)],
    );
    let mode = 'ok',
      mints = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (target: string, init: any) => {
        expect(target).toBe('https://api.tryclair.com/api/v1/sellerinfra/access-token');
        expect(init.headers.authorization).toBe('Bearer ' + license);
        expect(JSON.parse(init.body)).toEqual({ provider: 'ads', refreshToken: 'refresh-secret' });
        mints++;
        if (mode === 'outage') return Response.json({}, { status: 503 });
        if (mode === 'license') return Response.json({ code: 'license_invalid' }, { status: 401 });
        if (mode === 'revoked') return Response.json({ code: 'needs_reauth' }, { status: 409 });
        return Response.json({ token: 'short-lived-token', expiresIn: 3600, clientId: 'app-id' });
      }),
    );
    expect(await accessCredentials(env, sampleAccount.id)).toEqual({
      token: 'short-lived-token',
      clientId: 'app-id',
    });
    await accessCredentials(env, sampleAccount.id);
    expect(mints).toBe(1);
    const status = async () =>
      (await one<{ status: string }>(env.DB, 'SELECT status FROM control_accounts'))!.status;
    mode = 'outage';
    await expect(accessCredentials(env, sampleAccount.id, true)).rejects.toMatchObject({
      code: 'auth_unavailable',
      retryable: true,
    });
    mode = 'license';
    await expect(accessCredentials(env, sampleAccount.id, true)).rejects.toMatchObject({
      code: 'license_invalid',
      retryable: true,
    });
    expect(await status()).toBe('active');
    mode = 'revoked';
    await expect(accessCredentials(env, sampleAccount.id, true)).rejects.toMatchObject({
      code: 'needs_reauth',
    });
    expect(await status()).toBe('needs_reauth');
  });
});
