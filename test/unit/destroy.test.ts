import { describe, expect, it } from 'vitest';
import { destroy, resourcesFrom } from '../../scripts/destroy';
describe('destroy', () => {
  it('deletes every resource of an install and empties the bucket first', async () => {
    const r = resourcesFrom({
      name: 'shop',
      account_id: 'a'.repeat(32),
      workflows: [{ name: 'shop-report-run' }],
      kv_namespaces: [{ id: 'kv1' }, { id: 'kv2' }],
      d1_databases: [{ database_id: 'db1' }],
      r2_buckets: [{ bucket_name: 'shop-raw' }],
    });
    const calls: string[] = [];
    let objects = ['raw/a/b', 'chunks/x y'];
    const request: typeof fetch = async (target, init) => {
      const path = new URL(String(target)).pathname.split('/accounts/')[1]!.slice(32);
      calls.push((init?.method ?? 'GET') + ' ' + path);
      if (path === '/r2/buckets/shop-raw/objects')
        return Response.json({ success: true, result: objects.map((key) => ({ key })) });
      if (path.startsWith('/r2/buckets/shop-raw/objects/')) {
        objects = objects.filter((key) => encodeURIComponent(key) !== path.split('/objects/')[1]);
        return Response.json({ success: true, result: {} });
      }
      return Response.json({ success: true, result: {} });
    };
    await destroy({ CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32), CLOUDFLARE_API_TOKEN: 't' }, r, {
      progress: () => {},
      request,
    });
    expect(calls).toEqual([
      'DELETE /workers/scripts/shop',
      'DELETE /workflows/shop-report-run',
      'DELETE /storage/kv/namespaces/kv1',
      'DELETE /storage/kv/namespaces/kv2',
      'DELETE /d1/database/db1',
      'GET /r2/buckets/shop-raw/objects',
      'DELETE /r2/buckets/shop-raw/objects/raw%2Fa%2Fb',
      'DELETE /r2/buckets/shop-raw/objects/chunks%2Fx%20y',
      'GET /r2/buckets/shop-raw/objects',
      'DELETE /r2/buckets/shop-raw',
    ]);
  });
});
