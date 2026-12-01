import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    fileParallelism: false,
    include: ['test/unit/**/*.test.ts'],
    testTimeout: 30000,
    hookTimeout: 30000,
  },
});
