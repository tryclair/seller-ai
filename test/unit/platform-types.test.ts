import { it, expect } from 'vitest';
import type { Assets, BlobStore, KeyValue, RunQueue, SqlDatabase } from '../../src/platform/types';
// Compile-time check: Cloudflare's bindings fit the engine's interfaces. If code starts using a
// call that is not in src/platform/types.ts, or Cloudflare changes a shape, typecheck fails here.
type Fits<A, B> = A extends B ? true : false;
it('Cloudflare bindings fit the platform interfaces', () => {
  const checks: [
    Fits<D1Database, SqlDatabase>,
    Fits<R2Bucket, BlobStore>,
    Fits<KVNamespace, KeyValue>,
    Fits<Workflow<{ runId: string }>, RunQueue>,
    Fits<Fetcher, Assets>,
  ] = [true, true, true, true, true];
  expect(checks.every(Boolean)).toBe(true);
});
it('shares the OAuth cache for tokens when no TOKENS namespace is bound', async () => {
  const { withCloudflareDefaults } = await import('../../src/platform/cloudflare');
  const oauth = { name: 'oauth' },
    tokens = { name: 'tokens' };
  const base = { OAUTH_KV: oauth } as unknown as Parameters<typeof withCloudflareDefaults>[0];
  // A Deploy-button install: one namespace, shared.
  expect(withCloudflareDefaults(base).TOKENS).toBe(oauth);
  // A scripts/deploy.ts install: its own TOKENS namespace stays.
  expect(withCloudflareDefaults({ ...base, TOKENS: tokens } as unknown as typeof base).TOKENS).toBe(
    tokens,
  );
});
