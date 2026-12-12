import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mcpFetch } from '../../src/mcp/server';
import { fakeEnv, sampleAccount, samplePlan } from '../helpers';
import { getJob } from '../../src/registry';
import { jsonBody } from '../../src/util';
describe('public interfaces', () => {
  it('bounds chunked request bodies before parsing them', async () => {
    await expect(
      jsonBody(
        new Request('https://test.local', { method: 'POST', body: 'x'.repeat(1024 * 1024 + 1) }),
      ),
    ).rejects.toMatchObject({ code: 'body_too_large' });
  });
  it('checks setup input without touching any service', () => {
    const required = {
      CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32),
      CLOUDFLARE_API_TOKEN: 'test',
      LWA_CLIENT_ID: 'test',
      LWA_CLIENT_SECRET: 'test',
    };
    const result = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/setup.ts', '--check'], {
      encoding: 'utf8',
      env: { ...process.env, ...required },
    });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('No resources changed');
    const missing = spawnSync(
      process.execPath,
      ['--import', 'tsx', 'scripts/setup.ts', '--check'],
      { encoding: 'utf8', env: { ...process.env, ...required, LWA_CLIENT_SECRET: '' } },
    );
    expect(missing.status).not.toBe(0);
    expect(missing.stderr).toContain('LWA_CLIENT_SECRET');
  });
  it('serves MCP initialization and denies absent read scope', async () => {
    const request = () =>
      new Request('https://engine.test/mcp', {
        method: 'POST',
        headers: {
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
            clientInfo: { name: 'test', version: '1' },
          },
        }),
      });
    const jobs: Promise<unknown>[] = [],
      ctx = {
        waitUntil: (p: Promise<unknown>) => jobs.push(p),
        auth: { scope: ['read'] },
      } as unknown as ExecutionContext;
    const response = await mcpFetch(request(), fakeEnv(), ctx);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      result: { serverInfo: { name: 'sellerinfra' } },
    });
    await Promise.all(jobs);
    expect(
      (await mcpFetch(request(), fakeEnv(), { auth: { scope: [] } } as unknown as ExecutionContext))
        .status,
    ).toBe(403);
  });
  it('uses the source timezone for order dates and keeps order line identity', () => {
    const row = getJob('sp_orders').map(
      {
        amazon_order_id: 'order',
        order_item_id: 'line',
        sku: 'SKU',
        asin: 'B000000001',
        quantity: '1',
        purchase_date: '2026-10-02T01:00:00Z',
      },
      sampleAccount,
      samplePlan,
      { id: 'main' },
      0,
    );
    expect(row!.report_date).toBe('2026-10-01');
    expect(getJob('sp_orders').key).toEqual(['amazon_order_id', 'order_item_id']);
  });
  it('reads catalog money from its nested amount field', () => {
    const row = getJob('sp_ba_catalog_performance').map(
      {
        asin: 'B000000001',
        purchaseData: { searchTrafficSales: { amount: '123.45', currencyCode: 'USD' } },
      },
      sampleAccount,
      samplePlan,
      { id: 'main' },
      0,
    );
    expect(row!.search_traffic_sales).toBe('123.45');
  });
  it('keeps localized settlement amounts exact and rejects the wrong locale', () => {
    const job = getJob('sp_settlements'),
      part = { id: 'main' };
    expect(
      job.map(
        { settlement_id: '1', amount: '1.234,56' },
        { ...sampleAccount, country_code: 'DE', currency_code: 'EUR' },
        samplePlan,
        part,
        0,
      )!.amount,
    ).toBe('1234.56');
    expect(
      job.map({ settlement_id: '1', amount: '1,234.56' }, sampleAccount, samplePlan, part, 0)!
        .amount,
    ).toBe('1234.56');
    expect(() =>
      job.map({ settlement_id: '1', amount: '95,00' }, sampleAccount, samplePlan, part, 0),
    ).toThrow('marketplace number format');
  });
  it('reads day-first settlement dates and still blocks unknown or impossible ones', () => {
    const job = getJob('sp_settlements'),
      part = { id: 'main' },
      india = { ...sampleAccount, country_code: 'IN', currency_code: 'INR' };
    const map = (raw: Record<string, unknown>, a = india) =>
      job.map({ settlement_id: '1', amount: '10.00', ...raw }, a, samplePlan, part, 0)!;
    const dated = map({
      'posted-date': '20.11.2026',
      'posted-date-time': '20.11.2026 18:30:05 UTC',
    });
    expect(dated.report_date).toBe('2026-11-20');
    expect(dated.posted_date_time).toBe('2026-11-20T18:30:05Z');
    expect(map({ 'posted-date': '05.01.2026' }).report_date).toBe('2026-01-05');
    expect(map({ 'posted-date': '2026-11-19' }, sampleAccount).report_date).toBe('2026-11-19');
    expect(map({ 'posted-date': '' }).report_date).toBeNull();
    expect(() => map({ 'posted-date': '11.31.2026' })).toThrow('Invalid source date');
    expect(() => map({ 'posted-date': '20/11/2026' })).toThrow('Invalid source date');
    expect(() => map({ 'posted-date-time': '20.11.2026 25:00:00 UTC' })).toThrow(
      'Invalid source timestamp',
    );
  });
});
