import { afterEach, expect, it, vi } from 'vitest';
import { env as bindings } from 'cloudflare:test';
import type { Env, Part, Run } from '../../src/types';
import { sampleAccount } from '../helpers';
vi.mock('../../src/integrations', () => ({ keepaKey: async () => 'keepa-test-key' }));
vi.mock('../../src/db/control', () => ({ assertClaim: async () => {} }));
vi.mock('../../src/control/limits', () => ({ apiPermit: async () => 0 }));
const { keepaProducts, keepaTokenWait } = await import('../../src/amazon/keepa-client');
const { resetDB } = await import('../helpers');
const env = bindings as unknown as Env;
afterEach(() => vi.unstubAllGlobals());
const part20: Part = {
  id: 'products_0',
  asins: Array.from({ length: 20 }, (_, i) => 'B0' + String(i).padStart(8, '0')),
};
it('asks Keepa for the Buy Box seller along with stats', async () => {
  const urls: string[] = [];
  vi.stubGlobal('fetch', async (url: string) => {
    urls.push(url);
    return new Response('{"products":[]}');
  });
  const part: Part = { id: 'asins_0', asins: ['B0AAAAAAA1', 'B0AAAAAAA2'] };
  await keepaProducts(env, { ...sampleAccount, country_code: 'IN' }, {} as Run, part);
  const params = new URL(urls[0]!).searchParams;
  expect(params.get('buybox')).toBe('1');
  expect(params.get('rating')).toBe('1');
  expect(params.get('stats')).toBe('180');
  expect(params.get('domain')).toBe('10');
  expect(params.get('asin')).toBe('B0AAAAAAA1,B0AAAAAAA2');
});

it('works out how long to wait for Keepa tokens from its 429 answer', () => {
  // 20 products need about 80 tokens; 20 overdrawn means 100 short, 2 minutes at 60 a minute.
  expect(keepaTokenWait({ tokensLeft: -20, refillRate: 60, refillIn: 15000 }, 20)).toBe(125);
  // Enough tokens already: wait for the next refill, at least 30 seconds.
  expect(keepaTokenWait({ tokensLeft: 500, refillRate: 60, refillIn: 2000 }, 20)).toBe(30);
  // A slow plan waits longer, capped at an hour.
  expect(keepaTokenWait({ tokensLeft: -1000, refillRate: 5, refillIn: 1000 }, 20)).toBe(3600);
  // An answer without numbers waits five minutes.
  expect(keepaTokenWait(null, 20)).toBe(300);
});

it('waits for the refill on a 429 and holds every Keepa run until then', async () => {
  await resetDB(env);
  const now = new Date().toISOString();
  await env.DB.prepare(
    "INSERT INTO control_api_budgets(scope_key,operation,next_allowed_at,pacing_ms) VALUES('keepa','products',?,10000)",
  )
    .bind(now)
    .run();
  vi.stubGlobal('fetch', async () =>
    Response.json({ tokensLeft: -20, refillRate: 60, refillIn: 15000 }, { status: 429 }),
  );
  await expect(
    keepaProducts(env, { ...sampleAccount, country_code: 'IN' }, {} as Run, part20),
  ).rejects.toMatchObject({ code: 'keepa_tokens', retryable: true, retryAfter: 125 });
  const row = await env.DB.prepare(
    "SELECT next_allowed_at FROM control_api_budgets WHERE scope_key='keepa' AND operation='products'",
  ).first<{ next_allowed_at: string }>();
  expect(Date.parse(row!.next_allowed_at)).toBeGreaterThan(Date.now() + 120_000);
});

it('still gives up on other Keepa errors, retrying only server errors', async () => {
  vi.stubGlobal('fetch', async () => new Response('bad', { status: 400 }));
  await expect(
    keepaProducts(env, { ...sampleAccount, country_code: 'IN' }, {} as Run, part20),
  ).rejects.toMatchObject({ code: 'keepa_failed', retryable: false });
});
