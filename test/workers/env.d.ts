/// <reference types="@cloudflare/vitest-plugin/types" />
import type { D1Migration } from 'cloudflare:test';
import type { Env as WorkerEnv } from '../../src/types';
// The real Cloudflare bindings. They fit the engine's own interfaces in src/platform/types.ts.
type Bound = 'DB' | 'RAW' | 'ASSETS' | 'TOKENS' | 'OAUTH_KV' | 'REPORT_RUN';
// wrangler.jsonc binds no TOKENS namespace; withCloudflareDefaults() points TOKENS at OAUTH_KV.
declare global {
  namespace Cloudflare {
    interface Env extends Omit<WorkerEnv, Bound> {
      DB: D1Database;
      RAW: R2Bucket;
      ASSETS: Fetcher;
      TOKENS?: KVNamespace;
      OAUTH_KV: KVNamespace;
      REPORT_RUN: Workflow<{ runId: string }>;
      TEST_MIGRATIONS: D1Migration[];
    }
  }
}
