import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import type { Env } from './types';
import type { Background } from './platform/types';
import { handleFetch, handleScheduled } from './app';
import { runReport } from './workflows/run-report';
import { NodeSql } from './platform/node/sql';
import { FolderBlobs } from './platform/node/blobs';
import { TableKV } from './platform/node/kv';
import { NodeRunner } from './platform/node/runner';
import { migrate } from './platform/node/migrate';
import { folderAssets } from './platform/node/assets';
import { log } from './util';

// The Node host: SQLite for data, a folder for raw files, a table for the token cache, and our own
// runner for report runs. Everything above that (app.ts and the domain code) is the same code the
// Cloudflare host runs.
//
// Settings come from the process environment, then from <DATA_DIR>/secrets.env:
//   DATA_DIR        where the database and raw files live (default ./data)
//   PORT, BIND      where to listen (default 8787 on 127.0.0.1; Docker uses 0.0.0.0)
//   PUBLIC_URL      the address people use, when it differs from the request's host
//   TOKEN_ENC_KEY, ADMIN_API_KEY, MCP_ACCESS_KEY   made by scripts/node-keys.mjs
//   OWNER_PASSWORD  the setup page password
//   LWA_CLIENT_ID, LWA_CLIENT_SECRET, SELLERINFRA_LICENSE, CLAIR_API_URL   optional, as on Cloudflare

const APP_ROOT = process.env.APP_ROOT ?? resolve(dirname(fileURLToPath(import.meta.url)), '..');
export interface StartOptions {
  dataDir?: string;
  port?: number;
  bind?: string;
  // Values that win over the process environment and secrets.env. Tests use this.
  settings?: Record<string, string>;
  // Off in tests, so the test runner keeps its own signal handling.
  signals?: boolean;
  timer?: boolean;
}

function readEnvFile(path: string): Record<string, string> {
  if (!existsSync(path)) return {};
  const out: Record<string, string> = {};
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const m = /^\s*([A-Z][A-Z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (m) out[m[1]!] = m[2]!.replace(/^(['"])(.*)\1$/, '$2');
  }
  return out;
}
const SETTINGS = [
  'ADMIN_API_KEY',
  'TOKEN_ENC_KEY',
  'MCP_ACCESS_KEY',
  'OWNER_PASSWORD',
  'LWA_CLIENT_ID',
  'LWA_CLIENT_SECRET',
  'CLAIR_API_URL',
  'SELLERINFRA_LICENSE',
  'KEEPA_API_KEY',
  'MAX_ACTIVE_RUNS',
  'MAX_ACCOUNT_RUNS',
  'MAX_DECODE_BYTES',
  'MAX_DECODE_MS',
  'ALERT_WEBHOOK_URL',
  'PUBLIC_URL',
] as const;

export async function start(options: StartOptions = {}) {
  const DATA_DIR = resolve(options.dataDir ?? process.env.DATA_DIR ?? 'data');
  mkdirSync(join(DATA_DIR, 'raw'), { recursive: true, mode: 0o700 });
  const file = readEnvFile(join(DATA_DIR, 'secrets.env'));
  const settings: Partial<Record<(typeof SETTINGS)[number], string>> = {
    MAX_ACTIVE_RUNS: '10',
    MAX_ACCOUNT_RUNS: '4',
  };
  for (const name of SETTINGS) {
    const value = options.settings?.[name] || process.env[name] || file[name];
    if (value) settings[name] = value;
  }

  const db = new NodeSql(join(DATA_DIR, 'seller-ai.db'));
  const applied = await migrate(db, join(APP_ROOT, 'migrations'));
  if (applied.length) log('node.migrated', { count: applied.length, last: applied.at(-1) });

  const tokens = new TableKV(db, 'TOKENS'),
    oauth = new TableKV(db, 'OAUTH_KV');
  let env: Env;
  const runner = new NodeRunner(db, (runId, steps) => runReport(env, runId, steps), {
    maxActive: Number(settings.MAX_ACTIVE_RUNS),
    onError: (id, error) =>
      log('run.errored', { run: id, error: String((error as Error)?.message).slice(0, 300) }),
  });
  env = {
    ...settings,
    DB: db,
    RAW: new FolderBlobs(join(DATA_DIR, 'raw')),
    ASSETS: folderAssets(join(APP_ROOT, 'ui')),
    TOKENS: tokens,
    OAUTH_KV: oauth,
    REPORT_RUN: runner,
    HOST: 'node',
  } as Env;

  // Work started after a response (ctx.waitUntil) is tracked so shutdown can wait for it.
  const pending = new Set<Promise<unknown>>();
  const background: Background = {
    waitUntil(promise) {
      const p = promise.catch(() => {}).finally(() => pending.delete(p));
      pending.add(p);
    },
  };
  const publicUrl = settings.PUBLIC_URL ? new URL(settings.PUBLIC_URL) : undefined;
  const server = createServer((req, res) => void serve(req, res));
  async function serve(req: IncomingMessage, res: ServerResponse) {
    try {
      const host = req.headers.host ?? 'localhost';
      const url = new URL(req.url ?? '/', publicUrl?.origin ?? `http://${host}`);
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers))
        if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(', ') : v);
      // The caller's address comes from the socket. A caller cannot set it.
      headers.set('cf-connecting-ip', req.socket.remoteAddress ?? 'local');
      const method = req.method ?? 'GET';
      const request = new Request(url, {
        method,
        headers,
        ...(method === 'GET' || method === 'HEAD'
          ? {}
          : { body: Readable.toWeb(req) as ReadableStream, duplex: 'half' }),
      } as RequestInit);
      const response = await handleFetch(request, env, background);
      const out: Record<string, string | string[]> = {};
      response.headers.forEach((v, k) => {
        if (k === 'set-cookie') return;
        out[k] = v;
      });
      const cookies = response.headers.getSetCookie();
      if (cookies.length) out['set-cookie'] = cookies;
      res.writeHead(response.status, out);
      if (response.body && method !== 'HEAD')
        await Readable.fromWeb(response.body as never)
          .on('error', () => res.destroy())
          .pipe(res)
          .on('error', () => {});
      else res.end();
    } catch (error) {
      log('http.failed', { error: String((error as Error)?.message).slice(0, 300) });
      if (!res.headersSent) res.writeHead(500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { code: 'internal', message: 'Something went wrong.' } }));
    }
  }

  // The minute timer: the same scheduled() the Cloudflare cron calls.
  let timerBusy = false;
  const minute = async () => {
    if (timerBusy) return;
    timerBusy = true;
    try {
      await handleScheduled(env);
      await tokens.sweep();
      await oauth.sweep();
      await runner.sweep();
    } catch (error) {
      log('timer.failed', { error: String((error as Error)?.message).slice(0, 300) });
    } finally {
      timerBusy = false;
    }
  };
  const timer = options.timer === false ? undefined : setInterval(() => void minute(), 60_000);
  if (options.timer !== false) setTimeout(() => void minute(), 2_000).unref();
  runner.start();

  const bind = options.bind ?? process.env.BIND ?? '127.0.0.1';
  await new Promise<void>((r) =>
    server.listen(options.port ?? Number(process.env.PORT ?? 8787), bind, r),
  );
  const port = (server.address() as { port: number }).port;
  const url = publicUrl?.origin ?? `http://${bind === '0.0.0.0' ? 'localhost' : bind}:${port}`;
  log('node.started', { url });

  let closing = false;
  // Stops taking work, waits up to 30 seconds for runs in progress, then closes the database.
  const stop = async (signal = 'stop') => {
    if (closing) return;
    closing = true;
    log('node.stopping', { signal });
    clearInterval(timer);
    server.close();
    server.closeAllConnections();
    await runner.stop(30_000);
    await Promise.race([Promise.allSettled([...pending]), new Promise((r) => setTimeout(r, 5000))]);
    db.close();
  };
  if (options.signals !== false)
    for (const signal of ['SIGTERM', 'SIGINT'] as const)
      process.on(signal, () => void stop(signal).then(() => process.exit(0)));
  return { env, url, server, runner, db, minute, stop };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  start().catch((error) => {
    console.error(String((error as Error)?.message ?? error));
    process.exit(1);
  });
