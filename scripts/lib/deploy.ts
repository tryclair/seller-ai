import { readFile, writeFile, mkdir, chmod, rename } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { join, resolve } from 'node:path';
import { devNull } from 'node:os';
import { parse, type ParseError } from 'jsonc-parser';

export class SetupError extends Error {
  constructor(
    message: string,
    public code?: string,
  ) {
    super(message);
  }
}
export type SetupInput = Record<string, string>;
export interface SetupState {
  version?: 1;
  accountId?: string;
  workerName?: string;
  TOKEN_ENC_KEY: string;
  ADMIN_API_KEY: string;
  MCP_ACCESS_KEY?: string;
}
export const setupFields = [
  'CLOUDFLARE_ACCOUNT_ID',
  'CLOUDFLARE_API_TOKEN',
  'LWA_CLIENT_ID',
  'LWA_CLIENT_SECRET',
  'WORKER_NAME',
  'KEEPA_API_KEY',
  'CLAIR_API_URL',
  'SELLERINFRA_LICENSE',
] as const;

export function validateSetup(values: Record<string, unknown>): SetupInput {
  const required = ['CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_API_TOKEN'];
  const missing = required.filter((k) => typeof values[k] !== 'string' || !values[k]);
  if (missing.length) throw new SetupError('Fill in: ' + missing.join(', '));
  const input: SetupInput = {};
  for (const key of [...setupFields, 'PUBLIC_URL', 'ALERT_WEBHOOK_URL']) {
    if (typeof values[key] === 'string' && values[key]) input[key] = values[key] as string;
  }
  if (!!input.LWA_CLIENT_ID !== !!input.LWA_CLIENT_SECRET)
    throw new SetupError('Supply both LWA_CLIENT_ID and LWA_CLIENT_SECRET.');
  const clair = [input.CLAIR_API_URL, input.SELLERINFRA_LICENSE];
  if (clair.some(Boolean) && !clair.every(Boolean))
    throw new SetupError('Supply both CLAIR_API_URL and SELLERINFRA_LICENSE.');
  if (input.SELLERINFRA_LICENSE && !/^si_[A-Za-z0-9_-]{43}$/.test(input.SELLERINFRA_LICENSE))
    throw new SetupError('The license key looks wrong. It starts with si_ and has 46 characters.');
  input.WORKER_NAME ||= 'sellerinfra';
  if (!/^[a-z][a-z0-9-]{0,45}$/.test(input.WORKER_NAME))
    throw new SetupError(
      'Worker name must use lowercase letters, numbers, or dashes. Start with a letter.',
    );
  if (!/^[a-f0-9]{32}$/i.test(input.CLOUDFLARE_ACCOUNT_ID!))
    throw new SetupError(
      'Cloudflare account ID must have 32 letters and numbers. Copy it from your dashboard.',
    );
  if (input.PUBLIC_URL) {
    try {
      const url = new URL(input.PUBLIC_URL);
      if (
        url.protocol !== 'https:' ||
        url.username ||
        url.password ||
        url.pathname !== '/' ||
        url.search ||
        url.hash
      )
        throw new Error();
      input.PUBLIC_URL = url.origin;
    } catch {
      throw new SetupError('PUBLIC_URL must be an HTTPS origin, with no path.');
    }
  }
  return input;
}
function validateState(value: unknown): SetupState {
  const s = value as SetupState;
  if (
    !s ||
    typeof s !== 'object' ||
    !/^[a-f0-9]{64}$/.test(s.ADMIN_API_KEY) ||
    typeof s.TOKEN_ENC_KEY !== 'string' ||
    Buffer.from(s.TOKEN_ENC_KEY, 'base64').length !== 32
  )
    throw new SetupError('Setup keys are invalid. Restore your saved backup.');
  return s;
}
export async function readSetupState(root: string): Promise<SetupState | undefined> {
  try {
    return validateState(JSON.parse(await readFile(join(root, 'secrets.json'), 'utf8')));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw new SetupError('Cannot read setup keys. Restore your saved backup.');
  }
}
export async function privateWrite(path: string, value: unknown) {
  await mkdir(resolve(path, '..'), { recursive: true, mode: 0o700 });
  await chmod(resolve(path, '..'), 0o700);
  const temporary = path + '.' + randomBytes(6).toString('hex') + '.tmp';
  await writeFile(temporary, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
  await rename(temporary, path);
}
type CFResponse<T> = {
  success: boolean;
  result: T;
  errors?: { code: number; message?: string }[];
};
export function cloudflare(input: SetupInput, request: typeof fetch = fetch) {
  return async <T>(
    path: string,
    method = 'GET',
    body?: unknown,
    missingOK = false,
  ): Promise<T | undefined> => {
    let response: Response, value: CFResponse<T>;
    try {
      response = await request(
        `https://api.cloudflare.com/client/v4/accounts/${input.CLOUDFLARE_ACCOUNT_ID}${path}`,
        {
          method,
          headers: {
            authorization: 'Bearer ' + input.CLOUDFLARE_API_TOKEN,
            'content-type': 'application/json',
          },
          body: body ? JSON.stringify(body) : undefined,
          signal: AbortSignal.timeout(60000),
        },
      );
      value = (await response.json()) as CFResponse<T>;
    } catch {
      throw new SetupError('Cloudflare could not be reached. Check your network and try again.');
    }
    const codes = value.errors?.map((error) => error.code) ?? [];
    const notFound =
      ((path.startsWith('/workers/scripts/') || path === '/workers/subdomain') &&
        codes.includes(10007)) ||
      (path.startsWith('/r2/buckets/') && codes.includes(10006));
    if (missingOK && (response.status === 404 || (response.status === 400 && notFound)))
      return undefined;
    if (codes.includes(10042))
      throw new SetupError('Cloudflare R2 is not enabled on this account.', 'r2_not_enabled');
    if (!response.ok || !value.success)
      throw new SetupError(
        `Cloudflare ${method} ${path.split('?')[0]} failed (${response.status}; codes ${codes.join(',') || 'unknown'}): ${
          value.errors
            ?.map((e) => e.message)
            .filter(Boolean)
            .join('; ') || 'no details'
        }`,
        codes[0] === undefined ? undefined : 'cloudflare_' + codes[0],
      );
    return value.result;
  };
}
// Cloudflare has no API to enable R2. Open the account's R2 page and wait for the buyer.
export async function waitForR2(
  input: SetupInput,
  options: {
    progress: (message: string) => void;
    open: (url: string) => Promise<void>;
    request?: typeof fetch;
    sleep?: (ms: number) => Promise<void>;
    attempts?: number;
  },
) {
  const cf = cloudflare(input, options.request);
  options.progress(
    'Cloudflare R2 is not enabled on this account yet. Opening the R2 page. Click Enable R2 there, then come back; setup continues by itself.',
  );
  await options.open(`https://dash.cloudflare.com/${input.CLOUDFLARE_ACCOUNT_ID}/r2/overview`);
  for (let attempt = 0; attempt < (options.attempts ?? 180); attempt++) {
    await (options.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))))(5000);
    try {
      await cf('/r2/buckets?per_page=1');
      options.progress('R2 is enabled. Continuing.');
      return;
    } catch (error) {
      if (!(error instanceof SetupError) || error.code !== 'r2_not_enabled') throw error;
    }
  }
  throw new SetupError(
    'R2 is still not enabled. Enable it in the Cloudflare dashboard and run deploy again.',
  );
}
async function wrangler(root: string, input: SetupInput, args: string[]) {
  await new Promise<void>((accept, reject) => {
    const child = spawn(
      process.execPath,
      [join(root, 'node_modules/wrangler/bin/wrangler.js'), ...args, '--env-file', devNull],
      {
        cwd: root,
        env: {
          ...process.env,
          CLOUDFLARE_API_TOKEN: input.CLOUDFLARE_API_TOKEN,
          CLOUDFLARE_ACCOUNT_ID: input.CLOUDFLARE_ACCOUNT_ID,
          CLOUDFLARE_API_KEY: undefined,
          CLOUDFLARE_EMAIL: undefined,
          CF_API_KEY: undefined,
          CF_EMAIL: undefined,
          CF_API_TOKEN: undefined,
          CI: 'true',
          WRANGLER_SEND_METRICS: 'false',
        },
        stdio: ['ignore', 'ignore', 'pipe'],
        timeout: 10 * 60 * 1000,
      },
    );
    let stderr = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-4096);
    });
    child.on('error', () =>
      reject(new SetupError('Could not start Wrangler. Run npm ci and try again.')),
    );
    child.on('exit', (code) => {
      if (code === 0) return accept();
      // Wrangler explains its own failures. Keep its error lines, not its footer.
      const lines = stderr
        .replace(/\x1b\[[0-9;]*m/g, '')
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean);
      const at = lines.findIndex((line) => line.includes('[ERROR]'));
      const detail = (at >= 0 ? lines.slice(at) : lines.slice(-3))
        .filter((line) => !/learn more|open an issue|logs were written/i.test(line))
        .join(' ');
      reject(
        new SetupError(
          `Cloudflare ${args[0] === 'deploy' ? 'deploy' : 'database setup'} failed${detail ? ': ' + detail : ''}. Your keys are saved; run deploy again once it is fixed.`,
          /code: 100328|Free plan/.test(detail) ? 'workers_paid_required' : undefined,
        ),
      );
    });
  });
}
export async function runSetup(
  input: SetupInput,
  options: {
    deploy: boolean;
    root?: string;
    stateDir?: string;
    progress?: (message: string) => void;
    request?: typeof fetch;
    command?: (root: string, input: SetupInput, args: string[]) => Promise<void>;
  },
) {
  const root = options.root ?? process.cwd(),
    progress = options.progress ?? (() => {});
  const stateDir = options.stateDir ?? join(root, '.sellerinfra');
  const parseErrors: ParseError[] = [];
  const config = parse(await readFile(join(root, 'wrangler.jsonc'), 'utf8'), parseErrors, {
    allowTrailingComma: true,
  });
  if (parseErrors.length || !config?.workflows?.[0] || !config.vars)
    throw new SetupError('The Wrangler config is invalid. Restore wrangler.jsonc from the repo.');
  const name = input.WORKER_NAME!,
    bucket = name + '-raw',
    database = name + '-db';
  let saved = await readSetupState(stateDir);
  if (
    saved?.accountId &&
    (saved.accountId !== input.CLOUDFLARE_ACCOUNT_ID || saved.workerName !== name)
  )
    throw new SetupError(
      'These keys belong to a different install. Use its account and Worker name, or start in a fresh workspace.',
    );
  const cf = cloudflare(input, options.request);
  progress('Checking Cloudflare access.');
  const worker = await cf<{ bindings: { name: string }[] }>(
    `/workers/scripts/${name}/settings`,
    'GET',
    undefined,
    true,
  );
  if (worker && !saved)
    throw new SetupError(
      'This Worker already exists. Restore its setup backup before you deploy. No keys were changed.',
    );
  if (worker && !worker.bindings?.some((b) => b.name === 'TOKEN_ENC_KEY'))
    throw new SetupError('This Worker is not a Sellerinfra install. Choose another Worker name.');
  const bucketFound = await cf<{ name: string }>(`/r2/buckets/${bucket}`, 'GET', undefined, true);
  const namespaces: { id: string; title: string }[] = [];
  for (let page = 1; ; page++) {
    if (page > 100)
      throw new SetupError('Too many KV pages. Setup stopped before creating resources.');
    const entries = (await cf<{ id: string; title: string }[]>(
      `/storage/kv/namespaces?per_page=100&page=${page}`,
    ))!;
    namespaces.push(...entries);
    if (entries.length < 100) break;
  }
  const databases = (await cf<{ uuid: string; name: string }[]>(
    `/d1/database?name=${encodeURIComponent(database)}&per_page=100`,
  ))!.filter((d) => d.name === database);
  if (
    !saved &&
    (bucketFound ||
      namespaces.some((n) => [name + '-tokens', name + '-oauth'].includes(n.title)) ||
      databases.length)
  )
    throw new SetupError(
      'Setup resources already exist. Restore your backup or use a new Worker name.',
    );
  let subdomain = options.deploy
    ? await cf<{ subdomain: string }>('/workers/subdomain', 'GET', undefined, true)
    : undefined;
  saved = {
    TOKEN_ENC_KEY: randomBytes(32).toString('base64'),
    ADMIN_API_KEY: randomBytes(32).toString('hex'),
    MCP_ACCESS_KEY: randomBytes(32).toString('hex'),
    ...saved,
    version: 1,
    accountId: input.CLOUDFLARE_ACCOUNT_ID,
    workerName: name,
  };
  saved.MCP_ACCESS_KEY ??= randomBytes(32).toString('hex');
  await privateWrite(join(stateDir, 'secrets.json'), saved);
  progress('Saving install keys.');
  if (options.deploy && !subdomain?.subdomain) {
    subdomain = await cf<{ subdomain: string }>('/workers/subdomain', 'PUT', {
      subdomain: 'si-' + input.CLOUDFLARE_ACCOUNT_ID!.toLowerCase(),
    });
    if (!subdomain?.subdomain)
      throw new SetupError(
        'Cloudflare could not create the workers.dev subdomain. Check account access and retry.',
      );
  }
  if (!bucketFound) await cf('/r2/buckets', 'POST', { name: bucket });
  const kv = [];
  for (const [binding, suffix] of [
    ['TOKENS', 'tokens'],
    ['OAUTH_KV', 'oauth'],
  ]) {
    const title = name + '-' + suffix;
    if (namespaces.filter((entry) => entry.title === title).length > 1)
      throw new SetupError(
        'More than one KV store has this install name. Check the Cloudflare resources before retrying.',
      );
    const entry =
      namespaces.find((n) => n.title === title) ??
      (await cf<{ id: string }>('/storage/kv/namespaces', 'POST', { title }))!;
    kv.push({ binding, id: entry.id });
  }
  if (databases.length > 1)
    throw new SetupError(
      'More than one D1 database has this install name. Check the Cloudflare resources before retrying.',
    );
  const d1 =
    databases[0] ??
    (await cf<{ uuid: string; name: string }>('/d1/database', 'POST', { name: database }))!;
  progress('R2, KV, and the D1 database are ready.');
  Object.assign(config, {
    name,
    account_id: input.CLOUDFLARE_ACCOUNT_ID,
    kv_namespaces: kv,
    r2_buckets: [{ binding: 'RAW', bucket_name: bucket }],
    d1_databases: [
      {
        binding: 'DB',
        database_name: database,
        database_id: d1.uuid,
        migrations_dir: resolve(root, 'migrations'),
      },
    ],
    workers_dev: true,
    main: resolve(root, config.main),
    ...(config.assets
      ? { assets: { ...config.assets, directory: resolve(root, config.assets.directory) } }
      : {}),
    // The config is written to the state folder, so the page build must run from the repo.
    ...(config.build
      ? {
          build: {
            ...config.build,
            cwd: root,
            watch_dir: resolve(root, config.build.watch_dir ?? 'web/src'),
          },
        }
      : {}),
    $schema: join(root, 'node_modules/wrangler/config-schema.json'),
  });
  config.workflows[0].name = name + '-report-run';
  if (input.PUBLIC_URL) config.vars.PUBLIC_URL = input.PUBLIC_URL;
  const configPath = join(stateDir, 'wrangler.json');
  await writeFile(configPath, JSON.stringify(config, null, 2) + '\n');
  const secrets: Record<string, string> = {
    ADMIN_API_KEY: saved.ADMIN_API_KEY,
    TOKEN_ENC_KEY: saved.TOKEN_ENC_KEY,
    MCP_ACCESS_KEY: saved.MCP_ACCESS_KEY,
  };
  for (const key of [
    'KEEPA_API_KEY',
    'ALERT_WEBHOOK_URL',
    'LWA_CLIENT_ID',
    'LWA_CLIENT_SECRET',
    'CLAIR_API_URL',
    'SELLERINFRA_LICENSE',
  ])
    if (input[key]) secrets[key] = input[key];
  await privateWrite(join(stateDir, 'worker-secrets.json'), secrets);
  const url =
    input.PUBLIC_URL ??
    (subdomain ? `https://${name}.${subdomain.subdomain}.workers.dev` : undefined);
  if (options.deploy) {
    const command = options.command ?? wrangler;
    progress('Creating the database tables.');
    await command(root, input, [
      'd1',
      'migrations',
      'apply',
      'DB',
      '--remote',
      '--config',
      configPath,
    ]);
    progress('Deploying the Worker, Workflow, and one-minute cron.');
    await command(root, input, [
      'deploy',
      '--config',
      configPath,
      '--secrets-file',
      join(stateDir, 'worker-secrets.json'),
    ]);
    progress('Checking the deployed API and a database read.');
    const request = options.request ?? fetch;
    let ready = false;
    for (let attempt = 0; attempt < 6; attempt++) {
      try {
        const response = await request(url + '/api/accounts', {
          headers: { authorization: 'Bearer ' + saved.ADMIN_API_KEY },
          signal: AbortSignal.timeout(15000),
        });
        if (response.ok && Array.isArray(await response.json())) {
          const read = await request(url + '/api/query', {
            method: 'POST',
            headers: {
              authorization: 'Bearer ' + saved.ADMIN_API_KEY,
              'content-type': 'application/json',
            },
            body: JSON.stringify({ sql: 'SELECT 1 AS setup_check' }),
            signal: AbortSignal.timeout(30000),
          });
          if (read.ok && Array.isArray(((await read.json()) as { rows?: unknown[] }).rows)) {
            ready = true;
            break;
          }
        }
      } catch {}
      if (attempt < 5) await new Promise((r) => setTimeout(r, 2000));
    }
    if (!ready)
      throw new SetupError(
        'Deploy finished, but the API check failed. Check the Worker logs, then retry. Your keys are saved.',
      );
    progress('Deployed. The API and the database read both passed.');
  }
  return { url, workerName: name, configPath, stateDir, mcpUrl: url ? url + '/mcp' : undefined };
}
