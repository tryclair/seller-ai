import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { runCLI, timing } from '../../scripts/deploy';
import { runSetup, waitForR2, privateWrite, SetupError } from '../../scripts/lib/deploy';
import { openBrowser } from '../../scripts/lib/browser-setup';
import { resolveCloudflareAuth } from '../../scripts/lib/cloudflare-auth';
vi.mock('../../scripts/lib/cloudflare-auth', () => ({ resolveCloudflareAuth: vi.fn() }));
vi.mock('../../scripts/lib/browser-setup', async (original) => ({
  ...(await original<typeof import('../../scripts/lib/browser-setup')>()),
  openBrowser: vi.fn(),
}));
vi.mock('../../scripts/lib/deploy', async (original) => ({
  ...(await original<typeof import('../../scripts/lib/deploy')>()),
  runSetup: vi.fn(),
  waitForR2: vi.fn(),
}));
let dir: string;
async function arrange() {
  dir = await mkdtemp(join(tmpdir(), 'sellerinfra-cli-'));
  // CI (set by GitHub Actions) makes the run non-interactive; these tests cover the --login flow.
  for (const name of [
    'CI',
    'CLOUDFLARE_ACCOUNT_ID',
    'CLOUDFLARE_API_TOKEN',
    'LWA_CLIENT_ID',
    'LWA_CLIENT_SECRET',
  ])
    vi.stubEnv(name, '');
  vi.stubEnv('SELLERINFRA_LICENSE', 'si_' + 'k'.repeat(43));
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.mocked(resolveCloudflareAuth)
    .mockReset()
    .mockImplementation(async (values) => ({
      ...values,
      CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32),
      CLOUDFLARE_API_TOKEN: 'saved-login',
    }));
  vi.mocked(waitForR2).mockReset().mockResolvedValue(undefined);
  vi.mocked(openBrowser).mockReset().mockResolvedValue(undefined);
  vi.mocked(runSetup)
    .mockReset()
    .mockImplementation(async (_input, options) => {
      await privateWrite(join(options.stateDir!, 'secrets.json'), {
        writerPassword: 'a'.repeat(64),
        readerPassword: 'b'.repeat(64),
        ADMIN_API_KEY: 'c'.repeat(64),
        TOKEN_ENC_KEY: Buffer.alloc(32).toString('base64'),
      });
      return {
        url: 'https://engine.example',
        mcpUrl: 'https://engine.example/mcp',
        workerName: 'sellerinfra',
        stateDir: options.stateDir!,
        configPath: join(options.stateDir!, 'wrangler.json'),
      };
    });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (target: any) => {
      if (String(target).startsWith('https://api.cloudflare.com'))
        return Response.json({ success: false, errors: [{ code: 10007 }] }, { status: 400 });
      if (String(target).endsWith('/api/signin-link'))
        return Response.json(
          { url: 'https://engine.example/ui/signin?t=one-time' },
          { status: 201 },
        );
      if (String(target).endsWith('/api/accounts')) return Response.json([]);
      return Response.json({ rows: [{ setup_check: 1 }] });
    }),
  );
  return ['--state-dir', dir];
}
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  if (dir) await rm(dir, { recursive: true, force: true });
});
const LINK = 'https://engine.example/ui/signin?t=one-time';
describe('one-command setup', () => {
  it('deploys once with the license, opens the signed-in setup page, and reuses the deploy on rerun', async () => {
    const args = [...(await arrange()), '--login'];
    await runCLI(args);
    expect(runSetup).toHaveBeenCalledTimes(1);
    const input = vi.mocked(runSetup).mock.calls[0]![0];
    expect(input.SELLERINFRA_LICENSE).toBe('si_' + 'k'.repeat(43));
    expect(input.CLAIR_API_URL).toBe('https://api.tryclair.com');
    expect(input.DATABASE_URL).toBeUndefined();
    expect(vi.mocked(openBrowser).mock.calls.map((c) => c[0])).toEqual([LINK]);
    await runCLI(args);
    expect(runSetup).toHaveBeenCalledTimes(1);
    expect(vi.mocked(openBrowser).mock.calls.map((c) => c[0])).toEqual([LINK, LINK]);
    const signin = vi
      .mocked(fetch)
      .mock.calls.find((c) => String(c[0]).endsWith('/api/signin-link'))!;
    expect((signin[1] as RequestInit).headers).toEqual({
      authorization: 'Bearer ' + 'c'.repeat(64),
    });
  });
  it('waits for R2 to be enabled and then deploys without a restart', async () => {
    // --login marks the run interactive, which is when the wait is offered.
    const args = [...(await arrange()), '--login'];
    const deployed = vi.mocked(runSetup).getMockImplementation()!;
    vi.mocked(runSetup)
      .mockRejectedValueOnce(new SetupError('R2 off', 'r2_not_enabled'))
      .mockImplementation(deployed);
    await runCLI(args);
    expect(waitForR2).toHaveBeenCalledTimes(1);
    expect(vi.mocked(waitForR2).mock.calls[0]![0]).toMatchObject({
      CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32),
    });
    expect(runSetup).toHaveBeenCalledTimes(2);
    expect(vi.mocked(openBrowser).mock.calls.map((c) => c[0])).toEqual([LINK]);
  });
  it('opens the Workers plans page once and keeps retrying until the deploy succeeds', async () => {
    const args = [...(await arrange()), '--login'];
    timing.planRetryMs = 0;
    const deployed = vi.mocked(runSetup).getMockImplementation()!;
    vi.mocked(runSetup)
      .mockRejectedValueOnce(new SetupError('Free plan', 'workers_paid_required'))
      .mockRejectedValueOnce(new SetupError('Free plan', 'workers_paid_required'))
      .mockImplementation(deployed);
    await runCLI(args);
    expect(vi.mocked(openBrowser).mock.calls.map((c) => c[0])).toEqual([
      'https://dash.cloudflare.com/' + 'a'.repeat(32) + '/workers/plans',
      LINK,
    ]);
    expect(runSetup).toHaveBeenCalledTimes(3);
  });
});
