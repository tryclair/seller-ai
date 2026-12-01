import { defineConfig } from 'vitest/config';
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
// Integration and runtime tests run inside workerd against local D1, R2, KV, and Workflows.
export default defineConfig(async () => ({
  plugins: [
    cloudflareTest({
      main: './.wrangler/test-worker/index.js',
      wrangler: { configPath: './wrangler.jsonc' },
      miniflare: {
        bindings: {
          TEST_MIGRATIONS: await readD1Migrations('migrations'),
          LWA_CLIENT_ID: 'test-client',
          ADMIN_API_KEY: 'worker-test',
          TOKEN_ENC_KEY: btoa('x'.repeat(32)),
          MCP_ACCESS_KEY: 'test-access-key',
          CLAIR_API_URL: 'https://api.tryclair.com',
          SELLERINFRA_LICENSE: 'si_' + 'k'.repeat(43),
        },
      },
    }),
  ],
  test: {
    include: ['test/integration/**/*.test.ts', 'test/workers/**/*.test.ts'],
    setupFiles: ['./test/workers/setup.ts'],
    fileParallelism: false,
    testTimeout: 60000,
    hookTimeout: 60000,
  },
}));
