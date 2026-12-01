import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import type { Install } from './browser-setup';
import { readSetupState } from './deploy';

export async function sourceHash(root: string, values: Record<string, string | undefined>) {
  const hash = createHash('sha256');
  async function visit(path: string) {
    const entries = await readdir(path, { withFileTypes: true });
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const file = join(path, e.name);
      if (e.isDirectory()) await visit(file);
      else if (e.isFile()) {
        hash.update(relative(root, file) + '\0');
        hash.update(await readFile(file));
      }
    }
  }
  for (const dir of ['src', 'web', 'migrations', 'scripts']) await visit(join(root, dir));
  for (const file of ['wrangler.jsonc', 'package-lock.json'])
    hash.update(await readFile(join(root, file)));
  hash.update(
    JSON.stringify(
      Object.fromEntries(
        [
          'CLOUDFLARE_ACCOUNT_ID',
          'CLAIR_API_URL',
          'SELLERINFRA_LICENSE',
          'PUBLIC_URL',
          'KEEPA_API_KEY',
          'ALERT_WEBHOOK_URL',
          'LWA_CLIENT_ID',
          'LWA_CLIENT_SECRET',
        ].map((k) => [k, values[k] ?? null]),
      ),
    ),
  );
  return hash.digest('hex');
}
export async function resumeDeployment(
  state: Install,
  dir: string,
  hash: string,
  request: typeof fetch = fetch,
) {
  if (!state.deployedUrl || state.sourceHash !== hash) return null;
  const keys = await readSetupState(dir);
  if (!keys) return null;
  try {
    const saved = JSON.parse(await readFile(join(dir, 'result.json'), 'utf8'));
    if (saved.status !== 'deployed' || saved.url !== state.deployedUrl) return null;
    const headers = {
      authorization: 'Bearer ' + keys.ADMIN_API_KEY,
      'content-type': 'application/json',
    };
    const write = await request(saved.url + '/api/accounts', {
      headers,
      signal: AbortSignal.timeout(15000),
      redirect: 'error',
    });
    if (!write.ok || !Array.isArray(await write.json())) return null;
    const read = await request(saved.url + '/api/query', {
      method: 'POST',
      headers,
      body: JSON.stringify({ sql: 'SELECT 1 AS setup_check' }),
      signal: AbortSignal.timeout(30000),
      redirect: 'error',
    });
    if (!read.ok || !Array.isArray(((await read.json()) as { rows?: unknown[] }).rows)) return null;
    return saved as {
      status: 'deployed';
      url: string;
      workerName: string;
      configPath: string;
      stateDir: string;
      mcpUrl: string;
      secretsPath: string;
      completedAt: string;
    };
  } catch {
    return null;
  }
}
