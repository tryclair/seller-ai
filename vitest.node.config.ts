import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';
// The Node host. test/integration/* runs here and in workerd (vitest.workers.config.ts) with the
// same files, so both hosts must give the same answers. test/node/* covers the Node adapters.
const path = (p: string) => fileURLToPath(new URL(p, import.meta.url));
export default defineConfig({
  resolve: {
    alias: {
      'cloudflare:test': path('./test/node/cloudflare-test.ts'),
      'cloudflare:workers': path('./src/platform/node/workers-shim.ts'),
    },
  },
  test: {
    include: ['test/integration/**/*.test.ts', 'test/node/**/*.test.ts'],
    // The OAuth library imports 'cloudflare:workers'. Inline it so the alias above applies.
    server: { deps: { inline: ['@cloudflare/workers-oauth-provider'] } },
    fileParallelism: false,
    testTimeout: 60000,
    hookTimeout: 60000,
  },
});
