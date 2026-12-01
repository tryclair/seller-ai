import { describe, expect, it, vi } from 'vitest';
import { resolveCloudflareAuth } from '../../scripts/lib/cloudflare-auth';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const accountId = 'a'.repeat(32),
  otherId = 'b'.repeat(32),
  secret = 'test-oauth-secret';
const token = (type = 'oauth') => ({ code: 0, stdout: JSON.stringify({ type, token: secret }) });
const missing = { code: 1, stdout: '' };
const identity = (accounts = [{ id: accountId, name: 'My account' }]) => ({
  code: 0,
  stdout: JSON.stringify({ loggedIn: true, accounts }),
});

describe('Cloudflare deploy login', () => {
  it('uses a configured API token without running auth commands', async () => {
    const command = vi.fn();
    const values = { CLOUDFLARE_ACCOUNT_ID: accountId, CLOUDFLARE_API_TOKEN: 'test-api-token' };
    expect(await resolveCloudflareAuth(values, { root: '.', interactive: false, command })).toEqual(
      values,
    );
    expect(command).not.toHaveBeenCalled();
  });
  it('reuses a saved login and lets Wrangler refresh it', async () => {
    const command = vi.fn().mockResolvedValue(token());
    const values = { CLOUDFLARE_ACCOUNT_ID: accountId };
    const result = await resolveCloudflareAuth(values, { root: '.', interactive: true, command });
    expect(result.CLOUDFLARE_API_TOKEN).toBe(secret);
    expect(command.mock.calls).toEqual([[['auth', 'token', '--json'], false]]);
    expect(values).not.toHaveProperty('CLOUDFLARE_API_TOKEN');
  });
  it('opens login once and discovers the only account without printing its token', async () => {
    const command = vi
      .fn()
      .mockResolvedValueOnce(missing)
      .mockResolvedValueOnce({ code: 0, stdout: '' })
      .mockResolvedValueOnce(token())
      .mockResolvedValueOnce(identity());
    const messages: string[] = [];
    const result = await resolveCloudflareAuth(
      {},
      { root: '.', interactive: true, command, progress: (s) => messages.push(s) },
    );
    expect(result).toMatchObject({
      CLOUDFLARE_ACCOUNT_ID: accountId,
      CLOUDFLARE_API_TOKEN: secret,
    });
    expect(command.mock.calls).toEqual([
      [['auth', 'token', '--json'], false],
      [['login'], true],
      [['auth', 'token', '--json'], false],
      [['whoami', '--json'], false],
    ]);
    expect(messages.join(' ')).not.toContain(secret);
  });
  it('keeps browser login out of headless and CI calls', async () => {
    const command = vi.fn().mockResolvedValue(missing);
    await expect(
      resolveCloudflareAuth({}, { root: '.', interactive: false, command }),
    ).rejects.toThrow('set CLOUDFLARE_API_TOKEN');
    expect(command).toHaveBeenCalledTimes(1);
    expect(command.mock.calls[0]).toEqual([['auth', 'token', '--json'], false]);
  });
  it('stops when consent fails and never tries a deploy', async () => {
    const command = vi.fn().mockResolvedValue(missing);
    await expect(
      resolveCloudflareAuth({}, { root: '.', interactive: true, command }),
    ).rejects.toThrow('cancelled or failed');
    expect(command).toHaveBeenCalledTimes(2);
  });
  it('requires a choice for multiple accounts and checks the chosen target', async () => {
    const accounts = [
      { id: accountId, name: 'One' },
      { id: otherId, name: 'Two' },
    ];
    const command = vi
      .fn()
      .mockResolvedValueOnce(token())
      .mockResolvedValueOnce(identity(accounts));
    const choose = vi.fn().mockResolvedValue(otherId);
    expect(
      (await resolveCloudflareAuth({}, { root: '.', interactive: true, command, choose }))
        .CLOUDFLARE_ACCOUNT_ID,
    ).toBe(otherId);
    expect(choose).toHaveBeenCalledWith(accounts);
    const headless = vi
      .fn()
      .mockResolvedValueOnce(token())
      .mockResolvedValueOnce(identity(accounts));
    await expect(
      resolveCloudflareAuth({}, { root: '.', interactive: false, command: headless }),
    ).rejects.toThrow('More than one');
    const invalid = vi
      .fn()
      .mockResolvedValueOnce(token())
      .mockResolvedValueOnce(identity(accounts));
    await expect(
      resolveCloudflareAuth(
        {},
        { root: '.', interactive: true, command: invalid, choose: async () => 'not-an-account' },
      ),
    ).rejects.toThrow('not available');
  });
  it('can force device login instead of using an old API token', async () => {
    const command = vi
      .fn()
      .mockResolvedValueOnce({ code: 0, stdout: '' })
      .mockResolvedValueOnce(token());
    const result = await resolveCloudflareAuth(
      { CLOUDFLARE_API_TOKEN: 'old', CLOUDFLARE_ACCOUNT_ID: accountId },
      { root: '.', interactive: true, forceLogin: true, device: true, command },
    );
    expect(result.CLOUDFLARE_API_TOKEN).toBe(secret);
    expect(command.mock.calls[0]).toEqual([['login', '--device'], true]);
  });
  it('rejects a bad target or malformed auth output without leaking it', async () => {
    const command = vi.fn().mockResolvedValue({ code: 0, stdout: secret });
    await expect(
      resolveCloudflareAuth(
        { CLOUDFLARE_ACCOUNT_ID: 'bad' },
        { root: '.', interactive: true, command },
      ),
    ).rejects.toThrow('Invalid Cloudflare account');
    expect(command).not.toHaveBeenCalled();
    await expect(
      resolveCloudflareAuth({}, { root: '.', interactive: false, command }),
    ).rejects.toThrow('Cloudflare login is needed');
  });
  it('keeps ambient tokens and env files out of the native login command', async () => {
    const root = await mkdtemp(join(tmpdir(), 'sellerinfra-auth-'));
    await mkdir(join(root, 'node_modules/wrangler/bin'), { recursive: true });
    await writeFile(
      join(root, 'node_modules/wrangler/bin/wrangler.js'),
      `
      const assert = require('node:assert/strict');
      assert.equal(process.env.CLOUDFLARE_API_TOKEN, undefined);
      assert.equal(process.env.CLOUDFLARE_API_KEY, undefined);
      assert.equal(process.env.CF_API_TOKEN, undefined);
      const index = process.argv.indexOf('--env-file');
      assert.equal(process.argv[index + 1], require('node:os').devNull);
      console.log(JSON.stringify({ type: 'oauth', token: 'safe-native-token' }));
    `,
    );
    vi.stubEnv('CLOUDFLARE_API_TOKEN', 'ambient-token');
    vi.stubEnv('CLOUDFLARE_API_KEY', 'ambient-key');
    vi.stubEnv('CF_API_TOKEN', 'old-alias');
    try {
      const result = await resolveCloudflareAuth(
        { CLOUDFLARE_ACCOUNT_ID: accountId },
        { root, interactive: false },
      );
      expect(result.CLOUDFLARE_API_TOKEN).toBe('safe-native-token');
    } finally {
      vi.unstubAllEnvs();
      await rm(root, { recursive: true, force: true });
    }
  });
});
