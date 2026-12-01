import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SetupError } from './deploy';

// The deploy path inside Cloudflare Workers Builds (the "Deploy to Cloudflare" button and pushes
// to a copied repo). wrangler is already signed in there. Steps: apply migrations, deploy, then set
// any install key that is missing. It never prints a key and never replaces one that exists.
export const inWorkersBuilds = (env: NodeJS.ProcessEnv = process.env) => env.WORKERS_CI === '1';

export type Wrangler = (args: string[], options?: { input?: string }) => string;
const realWrangler: Wrangler = (args) =>
  execFileSync('npx', ['wrangler', ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  });
export const KEYS = {
  TOKEN_ENC_KEY: () => randomBytes(32).toString('base64'),
  ADMIN_API_KEY: () => randomBytes(32).toString('hex'),
  MCP_ACCESS_KEY: () => randomBytes(32).toString('hex'),
} as const;

export async function ciDeploy(
  wrangler: Wrangler = realWrangler,
  log: (line: string) => void = console.log,
) {
  log('Applying database migrations.');
  try {
    wrangler(['d1', 'migrations', 'apply', 'DB', '--remote']);
  } catch {
    throw new SetupError(
      'Database migrations failed. Nothing was deployed. See the build log above.',
    );
  }
  log('Deploying the Worker.');
  try {
    wrangler(['deploy']);
  } catch {
    throw new SetupError(
      'Deploy failed. Seller AI needs the Workers Paid plan and R2 turned on for this account. Turn them on, then click Retry build.',
    );
  }
  const listed = JSON.parse(wrangler(['secret', 'list', '--format', 'json']) || '[]') as {
    name: string;
  }[];
  const existing = new Set(listed.map((s) => s.name));
  const missing = Object.fromEntries(
    Object.entries(KEYS)
      .filter(([name]) => !existing.has(name))
      .map(([name, make]) => [name, make()]),
  );
  const names = Object.keys(missing);
  if (!names.length) {
    log('Install keys are already set.');
    return { set: [] as string[] };
  }
  const dir = mkdtempSync(join(tmpdir(), 'seller-ai-keys-'));
  try {
    const file = join(dir, 'secrets.json');
    writeFileSync(file, JSON.stringify(missing), { mode: 0o600 });
    wrangler(['secret', 'bulk', file]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  log('Set new install keys: ' + names.join(', '));
  return { set: names };
}
