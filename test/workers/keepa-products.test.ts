import { expect, it } from 'vitest';
import { env as bindings } from 'cloudflare:test';
import { withCloudflareDefaults } from '../../src/platform/cloudflare';
import type { Env, Part } from '../../src/types';
import { directMetadata } from '../../src/workflows/service';
import { getJob } from '../../src/registry';
import { get } from '../../src/registry/types';
const env = withCloudflareDefaults(bindings);
const job = getJob('ext_product_details');
const part: Part = {
  id: 'asins_0',
  asins: ['B0AAAAAAA1', 'B0AAAAAAA2'],
  options: { domain: '10' },
};
// The shape Keepa's /product returns: the marketplace is domainId, there is no domain field.
const product = (asin: string, domainId = 10) => ({ asin, domainId, title: 'Case', brand: 'ACME' });
async function saved(products: unknown[]) {
  const id = crypto.randomUUID();
  await env.RAW.put(`raw/${id}.json`, JSON.stringify({ products }));
  await env.RAW.put(`raw/${id}.manifest.json`, JSON.stringify({ rawKey: `raw/${id}.json` }));
  return `raw/${id}.manifest.json`;
}
it('accepts a full Keepa product page, which names the marketplace domainId', async () => {
  const key = await saved([product('B0AAAAAAA1'), product('B0AAAAAAA2')]);
  await expect(directMetadata(env, key, job, part)).resolves.toBeNull();
});
it('still rejects a page that leaves out an ASIN or comes from another marketplace', async () => {
  await expect(
    directMetadata(env, await saved([product('B0AAAAAAA1')]), job, part),
  ).rejects.toMatchObject({ code: 'incomplete_products' });
  await expect(
    directMetadata(env, await saved([product('B0AAAAAAA1'), product('B0AAAAAAA2', 1)]), job, part),
  ).rejects.toMatchObject({ code: 'incomplete_products' });
});
it('stores the marketplace from domainId', () => {
  expect(job.columns.domain!.source).toEqual(['domainId']);
  expect(get(product('B0AAAAAAA1'), 'domainId')).toBe(10);
});
