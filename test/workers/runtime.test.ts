import { it, expect, vi } from 'vitest';
import { SELF, introspectWorkflowInstance, env as bindings } from 'cloudflare:test';
import { withCloudflareDefaults } from '../../src/platform/cloudflare';
import type { Env, RawManifest } from '../../src/types';
import { archive, readManifest } from '../../src/load/archive';
import { makeChunks } from '../../src/load/chunks';
import { getJob } from '../../src/registry';
import { activeRun, insertAccount, resetDB } from '../helpers';
import type { Account, Plan } from '../../src/types';
const sampleAccount: Account = {
  id: 'acct_worker',
  kind: 'ads',
  amazon_id: '123',
  marketplace_id: 'ATVPDKIKX0DER',
  country_code: 'US',
  region: 'NA',
  business_key: 'test',
  currency_code: 'USD',
  source_timezone: 'America/Los_Angeles',
  name: 'Test',
  status: 'active',
  credentials_version: 1,
  lwa_client_id: null,
};
const samplePlan: Plan = {
  version: 1,
  jobVersion: 1,
  mode: 'sync',
  window: { start: '2026-10-01', end: '2026-10-02' },
  asOf: '2026-10-03T12:00:00Z',
  timezone: 'America/Los_Angeles',
  generation: '1',
  target: '2026-10-02',
  partitionKind: 'day',
};
const env = withCloudflareDefaults(bindings);
it('serves health and blocks unauthenticated reads in Workers', async () => {
  const health = await SELF.fetch('https://sellerinfra.test/health');
  expect(health.status).toBe(200);
  expect(await health.json()).toMatchObject({ name: 'sellerinfra' });
  expect((await SELF.fetch('https://sellerinfra.test/api/accounts')).status).toBe(401);
  const mcp = await SELF.fetch('https://sellerinfra.test/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  });
  expect(mcp.status).toBe(401);
  expect(mcp.headers.get('www-authenticate')).toContain('resource_metadata');
});
it('opens the MCP server with the access key and nothing else', async () => {
  const call = (key: string) =>
    SELF.fetch('https://sellerinfra.test/mcp', {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + key,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-11-25',
          capabilities: {},
          clientInfo: { name: 't', version: '1' },
        },
      }),
    });
  const ok = await call('test-access-key');
  expect(ok.status).toBe(200);
  expect(await ok.json()).toMatchObject({ result: { serverInfo: { name: 'sellerinfra' } } });
  expect((await call('wrong-key')).status).toBe(401);
});
it('archives gzip bytes to real R2 and streams them into reusable chunks', async () => {
  const source = 'worker_gzip',
    body = new Response(
      '[{"date":"2026-10-01","campaignId":999999999999999999,"cost":0.100000000000000001,"impressions":1,"clicks":1}]',
    ).body!.pipeThrough(new CompressionStream('gzip'));
  const key = await archive(env, source, new Response(body), {
    sourceId: source,
    accountId: sampleAccount.id,
    job: 'ads_sp_campaign',
    plan: samplePlan,
    part: { id: 'main' },
    compression: 'gzip',
    format: 'json',
    capturedAt: samplePlan.asOf,
  });
  const manifest = await readManifest<RawManifest>(env.RAW, key);
  expect(manifest.bytes).toBeGreaterThan(0);
  const chunksKey = await makeChunks(env, key, getJob('ads_sp_campaign'), sampleAccount),
    chunks = await readManifest<{ chunks: string[]; rows: number }>(env.RAW, chunksKey);
  expect(chunks.rows).toBe(1);
  const chunk = JSON.parse(await (await env.RAW.get(chunks.chunks[0]!))!.text());
  expect(chunk.row.campaign_id).toBe('999999999999999999');
  expect(chunk.row.spend).toBe('0.100000000000000001');
  expect(await makeChunks(env, key, getJob('ads_sp_campaign'), sampleAccount)).toBe(chunksKey);
});
it('runs the real Workflow wrapper with durable retry and saved step results', async () => {
  const name = 'runtime_retry';
  await using instance = await introspectWorkflowInstance(bindings.REPORT_RUN, name);
  const r = {
    id: name,
    account_id: sampleAccount.id,
    job: 'ads_sp_campaign',
    root_run_id: name,
    claim_version: '1',
    status: 'running',
    attempt_number: 1,
    plan: samplePlan,
  };
  await instance.modify(async (m) => {
    await m.disableSleeps();
    for (const [step, value] of Object.entries({
      context_0: {
        ok: false,
        error: { code: 'rate_wait', message: 'Wait', retryable: true, after: 2 },
      },
      context_1: { ok: true, value: { r, a: sampleAccount } },
      begin_0: { ok: true },
      freeze_inputs_0: { ok: true, value: 'plans/test' },
      read_inputs_0: { ok: true, value: { version: 1, parts: [], complete: true } },
      window_archive_0: { ok: true, value: 'windows/test' },
      publish_0: {
        ok: true,
        value: { seen: 0, inserted: 0, updated: 0, deleted: 0, unchanged: 0 },
      },
    }))
      await m.mockStepResult({ name: step }, JSON.stringify(value));
  });
  await env.REPORT_RUN.create({ id: name, params: { runId: name } });
  await instance.waitForStatus('complete');
  expect(await instance.getOutput()).toMatchObject({ seen: 0, inserted: 0 });
});
it('fetches a report, archives it, loads it, and serves a SQL result through the deployed bundle', async () => {
  await resetDB(env);
  await insertAccount(env);
  const runId = (await activeRun(env)).id;
  const gzip = new Uint8Array(
    await new Response(
      new Response(
        '[{"date":"2026-10-01","campaignId":999999999999999999,"campaignName":"Campaign","impressions":10,"clicks":1,"spend":0.100000000000000001}]',
      ).body!.pipeThrough(new CompressionStream('gzip')),
    ).arrayBuffer(),
  );
  const calls: string[] = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push(url);
    if (url === 'https://advertising-api.amazon.com/reporting/reports' && init?.method === 'POST')
      return Response.json({ reportId: 'amazon_test_report' });
    if (url === 'https://advertising-api.amazon.com/reporting/reports/amazon_test_report')
      return Response.json({ status: 'COMPLETED', url: 'https://report.example.test/download' });
    if (url === 'https://report.example.test/download') return new Response(gzip);
    throw new Error('Unexpected external request.');
  });
  try {
    await env.TOKENS.put(
      'access:acct_test:1',
      JSON.stringify({ token: 'local-fixture-token', expiresAt: Date.now() + 3600000 }),
    );
    await using instance = await introspectWorkflowInstance(bindings.REPORT_RUN, runId);
    await env.REPORT_RUN.create({ id: runId, params: { runId } });
    await instance.waitForStatus('complete');
    expect(await instance.getOutput()).toMatchObject({ inserted: 1 });
    const response = await SELF.fetch('https://sellerinfra.test/api/query', {
      method: 'POST',
      headers: { authorization: 'Bearer worker-test', 'content-type': 'application/json' },
      body: JSON.stringify({ sql: 'SELECT campaign_id,spend FROM ads_daily' }),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      rows: [{ campaign_id: '999999999999999999', spend: 0.1 }],
    });
    expect(calls.filter((x) => x.endsWith('/download'))).toHaveLength(1);
    expect(
      (await env.RAW.list({ prefix: 'raw/acct_test/ads_sp_campaign/' })).objects.length,
    ).toBeGreaterThan(0);
    const status = await SELF.fetch('https://sellerinfra.test/api/sync/status', {
      headers: { authorization: 'Bearer worker-test' },
    });
    expect(await status.json()).toMatchObject({ jobs: [{ job: 'ads_sp_campaign', status: 'ok' }] });
  } finally {
    vi.unstubAllGlobals();
  }
});
