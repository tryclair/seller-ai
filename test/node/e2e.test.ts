import { describe, it, expect, vi, afterEach } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { start } from '../../src/node';
import { activeRun, insertAccount } from '../helpers';
import { one } from '../../src/db/client';

// The whole Node host: HTTP server, runner, SQLite file and raw folder. Amazon is faked.
const SETTINGS = {
  ADMIN_API_KEY: 'node-admin',
  TOKEN_ENC_KEY: btoa('x'.repeat(32)),
  MCP_ACCESS_KEY: 'node-mcp',
  OWNER_PASSWORD: 'correct horse',
  LWA_CLIENT_ID: 'test-client',
};
const realFetch = globalThis.fetch;
afterEach(() => vi.unstubAllGlobals());
async function fakeAmazon(
  server: { url: string },
  polls: { n: number },
  holdDownload?: Promise<void>,
) {
  const gzip = new Uint8Array(
    await new Response(
      new Response(
        '[{"date":"2026-10-01","campaignId":999999999999999999,"campaignName":"Campaign","impressions":10,"clicks":1,"spend":0.100000000000000001}]',
      ).body!.pipeThrough(new CompressionStream('gzip')),
    ).arrayBuffer(),
  );
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.startsWith(server.url)) return realFetch(input, init);
    if (url === 'https://advertising-api.amazon.com/reporting/reports' && init?.method === 'POST')
      return Response.json({ reportId: 'amazon_test_report' });
    if (url === 'https://advertising-api.amazon.com/reporting/reports/amazon_test_report') {
      polls.n++;
      return Response.json({ status: 'COMPLETED', url: 'https://report.example.test/download' });
    }
    if (url === 'https://report.example.test/download') {
      await holdDownload;
      return new Response(gzip);
    }
    throw new Error('Unexpected external request: ' + url);
  });
}
const until = async (check: () => Promise<boolean>, ms = 20000) => {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error('Timed out waiting.');
    await new Promise((r) => setTimeout(r, 50));
  }
};
describe('Node host end to end', () => {
  it('runs a report, publishes it, and serves it through /api/query and MCP', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'node-e2e-'));
    const host = await start({
      dataDir,
      port: 0,
      settings: SETTINGS,
      signals: false,
      timer: false,
    });
    try {
      await fakeAmazon(host, { n: 0 });
      await insertAccount(host.env);
      await host.env.TOKENS.put(
        'access:acct_test:1',
        JSON.stringify({ token: 'local-fixture-token', expiresAt: Date.now() + 3600000 }),
      );
      const runId = (await activeRun(host.env)).id;
      await host.env.REPORT_RUN.create({ id: runId, params: { runId } });
      const handle = await host.env.REPORT_RUN.get(runId);
      await until(async () => (await handle.status()).status === 'complete');
      expect((await handle.status()).output).toMatchObject({ inserted: 1 });

      const query = await fetch(host.url + '/api/query', {
        method: 'POST',
        headers: { authorization: 'Bearer node-admin', 'content-type': 'application/json' },
        body: JSON.stringify({ sql: 'SELECT campaign_id,spend FROM ads_daily' }),
      });
      expect(await query.json()).toMatchObject({
        rows: [{ campaign_id: '999999999999999999', spend: 0.1 }],
      });
      const mcp = await fetch(host.url + '/mcp', {
        method: 'POST',
        headers: {
          authorization: 'Bearer node-mcp',
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'query', arguments: { sql: 'SELECT count(*) AS n FROM ads_daily' } },
        }),
      });
      expect(mcp.status).toBe(200);
      expect(JSON.stringify(await mcp.json())).toContain('\\"n\\":1');
      const health = await fetch(host.url + '/api/health');
      expect(await health.json()).toEqual({ status: 'ok' });
    } finally {
      await host.stop();
    }
  });
  it('finishes a run after the process stops mid-run, with no doubled rows', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'node-crash-'));
    let release!: () => void;
    const hold = new Promise<void>((r) => (release = r));
    const first = await start({
      dataDir,
      port: 0,
      settings: SETTINGS,
      signals: false,
      timer: false,
    });
    await fakeAmazon(first, { n: 0 }, hold);
    await insertAccount(first.env);
    await first.env.TOKENS.put(
      'access:acct_test:1',
      JSON.stringify({ token: 'local-fixture-token', expiresAt: Date.now() + 3600000 }),
    );
    const runId = (await activeRun(first.env)).id;
    await first.env.REPORT_RUN.create({ id: runId, params: { runId } });
    // Wait until the request and poll steps are saved and the download is in progress.
    await until(
      async () =>
        !!(await one(
          first.db,
          "SELECT 1 FROM platform_steps WHERE run_id=? AND name LIKE 'part_0_poll_%' AND result IS NOT NULL",
          [runId],
        )),
    );
    // Simulate a crash: drop the lease without finishing, as a dead process would.
    void first.stop();
    await new Promise((r) => setTimeout(r, 100));
    release();

    const second = await start({
      dataDir,
      port: 0,
      settings: SETTINGS,
      signals: false,
      timer: false,
    });
    try {
      await fakeAmazon(second, { n: 0 });
      await second.db
        .prepare("UPDATE platform_runs SET lease_until='2000-01-01T00:00:00.000Z' WHERE id=?")
        .bind(runId)
        .run();
      await second.runner.tick();
      const handle = await second.env.REPORT_RUN.get(runId);
      await until(async () => (await handle.status()).status === 'complete');
      const rows = await one<{ n: number }>(second.db, 'SELECT count(*) AS n FROM ads_daily');
      expect(rows!.n).toBe(1);
      // The saved request step was reused, not sent to Amazon again.
      const requests = await one<{ n: number }>(
        second.db,
        "SELECT attempts AS n FROM platform_steps WHERE run_id=? AND name='part_0_request_0'",
        [runId],
      );
      expect(requests!.n).toBe(1);
    } finally {
      await second.stop();
    }
  });
  it('signs the owner in with the password and refuses a wrong one', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'node-signin-'));
    const host = await start({
      dataDir,
      port: 0,
      settings: SETTINGS,
      signals: false,
      timer: false,
    });
    try {
      const post = (password: string) =>
        fetch(host.url + '/ui/api/signin', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-sellerinfra': '1' },
          body: JSON.stringify({ password }),
        });
      expect(await fetch(host.url + '/ui/api/signin-options').then((r) => r.json())).toEqual({
        password: true,
      });
      expect((await post('wrong')).status).toBe(401);
      await new Promise((r) => setTimeout(r, 3100));
      const ok = await post('correct horse');
      expect(ok.status).toBe(204);
      const cookie = ok.headers.get('set-cookie')!.split(';')[0]!;
      const me = await fetch(host.url + '/ui/api/me', { headers: { cookie } });
      expect(me.status).toBe(200);
      const page = await fetch(host.url + '/');
      expect(page.status).toBe(200);
    } finally {
      await host.stop();
    }
  });
});
