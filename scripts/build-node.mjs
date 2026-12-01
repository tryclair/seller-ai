// Bundles the Node host (src/node.ts) into dist/node.js. 'cloudflare:workers' is replaced by a
// small shim; the OAuth library only uses it for an instanceof check.
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
await build({
  entryPoints: [fileURLToPath(new URL('../src/node.ts', import.meta.url))],
  outfile: fileURLToPath(new URL('../dist/node.js', import.meta.url)),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: true,
  logLevel: 'warning',
  alias: {
    'cloudflare:workers': fileURLToPath(
      new URL('../src/platform/node/workers-shim.ts', import.meta.url),
    ),
  },
  // Some dependencies are CommonJS and call require().
  banner: {
    js: "import { createRequire as __seller_ai_require } from 'node:module'; const require = __seller_ai_require(import.meta.url);",
  },
});
