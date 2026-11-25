import { afterEach, expect, it, vi } from 'vitest';
import { env as bindings } from 'cloudflare:test';
import type { Env, Part, Run } from '../../src/types';
import { sampleAccount } from '../helpers';
vi.mock('../../src/integrations', () => ({ keepaKey: async () => 'keepa-test-key' }));
vi.mock('../../src/db/control', () => ({ assertClaim: async () => {} }));
vi.mock('../../src/control/limits', () => ({ apiPermit: async () => 0 }));
const { keepaProducts } = await import('../../src/amazon/keepa-client');
const env = bindings as unknown as Env;
afterEach(() => vi.unstubAllGlobals());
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
