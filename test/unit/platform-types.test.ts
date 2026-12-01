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
