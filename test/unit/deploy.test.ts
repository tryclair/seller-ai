import { lock } from 'proper-lockfile';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, cp, readFile, writeFile, stat, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { deploy } from '../../scripts/deploy';
import {
  validateSetup,
  runSetup,
  readSetupState,
  waitForR2,
  SetupError,
} from '../../scripts/lib/deploy';

const fields = {
  CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32),
  CLOUDFLARE_API_TOKEN: 'private-cloudflare-token',
  LWA_CLIENT_ID: 'app-id',
  LWA_CLIENT_SECRET: 'private-amazon-secret',
};
const roots: string[] = [];
async function workspace() {
  const root = await mkdtemp(join(tmpdir(), 'sellerinfra-setup-'));
  roots.push(root);
  await cp('wrangler.jsonc', join(root, 'wrangler.jsonc'));
  return root;
}
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});
function cloud() {
  let worker = false;
  const buckets = new Set<string>();
  const kv: { id: string; title: string }[] = [],
    databases: { uuid: string; name: string }[] = [];
  const calls: { path: string; method: string; body: Record<string, unknown> }[] = [];
  const request: typeof fetch = async (target, init) => {
    const url = new URL(String(target)),
      method = init?.method ?? 'GET';
    const body = JSON.parse(String(init?.body ?? '{}'));
    calls.push({ path: url.pathname + url.search, method, body });
    if (url.hostname.endsWith('workers.dev')) {
      expect((init?.headers as Record<string, string>).authorization).toMatch(
        /^Bearer [a-f0-9]{64}$/,
      );
      return Response.json(
        url.pathname === '/api/accounts' ? [] : { rows: [{ setup_check: '1' }] },
      );
    }
    let result: unknown = {};
    const path = url.pathname.split('/accounts/')[1]!.slice(32);
    if (path.endsWith('/settings')) {
      if (!worker)
        return Response.json({ success: false, errors: [{ code: 10007 }] }, { status: 400 });
      result = { bindings: [{ name: 'TOKEN_ENC_KEY' }] };
    } else if (path === '/workers/subdomain') result = { subdomain: 'buyer' };
    else if (path.startsWith('/r2/buckets/')) {
      if (!buckets.has(path.split('/').pop()!))
        return Response.json({ success: false, errors: [{ code: 10006 }] }, { status: 400 });
      result = { name: 'sellerinfra-raw' };
    } else if (path === '/r2/buckets') buckets.add(body.name);
    else if (path === '/storage/kv/namespaces') {
      if (method === 'GET') {
        const start = (Number(url.searchParams.get('page') ?? 1) - 1) * 100;
        result = kv.slice(start, start + 100);
      } else {
        const entry = { id: String(kv.length + 1).padStart(32, '0'), title: body.title };
        kv.push(entry);
        result = entry;
      }
    } else if (path === '/d1/database') {
      if (method === 'GET') {
        const name = url.searchParams.get('name');
        result = databases.filter((d) => !name || d.name === name);
      } else {
        const entry = {
          uuid: '00000000-0000-4000-8000-' + String(databases.length + 1).padStart(12, '0'),
          name: body.name,
        };
        databases.push(entry);
        result = entry;
      }
    } else throw new Error('Unexpected cloud path: ' + path);
    return Response.json({ success: true, result });
  };
  // Setup runs Wrangler twice: D1 migrations, then the deploy.
  const command = vi.fn(async (_root: string, _input: unknown, args: string[]) => {
    const config = join(_root, '.sellerinfra/wrangler.json');
    if (args[0] === 'd1')
      expect(args).toEqual(['d1', 'migrations', 'apply', 'DB', '--remote', '--config', config]);
    else {
      expect(args).toEqual([
        'deploy',
        '--config',
        config,
        '--secrets-file',
        join(_root, '.sellerinfra/worker-secrets.json'),
      ]);
      worker = true;
    }
  });
  return {
    request,
    command,
    calls,
    kv,
    databases,
    setWorker: () => {
      worker = true;
    },
  };
}

describe('Cloudflare setup', () => {
  it('deploys, migrates D1, checks the API, and reruns without changing keys or adding resources', async () => {
    const root = await workspace(),
      cf = cloud(),
      progress: string[] = [];
    const options = {
      root,
      deploy: true,
      ...cf,
      progress: (s: string) => progress.push(s),
    };
    expect(await runSetup(validateSetup(fields), options)).toMatchObject({
      url: 'https://sellerinfra.buyer.workers.dev',
      workerName: 'sellerinfra',
    });
    const saved = await readSetupState(join(root, '.sellerinfra'));
    expect(saved?.ADMIN_API_KEY).toMatch(/^[a-f0-9]{64}$/);
    expect((await stat(join(root, '.sellerinfra/secrets.json'))).mode & 0o777).toBe(0o600);
    expect((await stat(join(root, '.sellerinfra'))).mode & 0o777).toBe(0o700);
    const config = JSON.parse(await readFile(join(root, '.sellerinfra/wrangler.json'), 'utf8'));
    expect(config.hyperdrive).toBeUndefined();
    expect(config.d1_databases).toEqual([
      {
        binding: 'DB',
        database_name: 'sellerinfra-db',
        database_id: cf.databases[0]!.uuid,
        migrations_dir: join(root, 'migrations'),
      },
    ]);
    expect(config.triggers.crons).toEqual(['* * * * *']);
    expect(JSON.stringify(config)).not.toContain(fields.LWA_CLIENT_SECRET);
    const workerSecrets = JSON.parse(
      await readFile(join(root, '.sellerinfra/worker-secrets.json'), 'utf8'),
    );
    expect(workerSecrets).not.toHaveProperty('CLOUDFLARE_API_TOKEN');
    expect(workerSecrets.MCP_ACCESS_KEY).toMatch(/^[a-f0-9]{64}$/);
    expect(workerSecrets.MCP_ACCESS_KEY).toBe(saved?.MCP_ACCESS_KEY);
    await runSetup(validateSetup(fields), options);
    expect(await readSetupState(join(root, '.sellerinfra'))).toEqual(saved);
    expect(cf.kv).toHaveLength(2);
    expect(cf.databases).toHaveLength(1);
    expect(
      cf.calls.filter((c) => c.method === 'POST' && c.path.endsWith('/r2/buckets')),
    ).toHaveLength(1);
    expect(cf.calls.filter((c) => c.path.endsWith('/api/query'))).toHaveLength(2);
    expect(cf.calls.filter((c) => c.method === 'PUT')).toHaveLength(0);
    expect(
      cf.calls.filter((c) => c.method === 'POST' && c.path.endsWith('/d1/database')),
    ).toHaveLength(1);
    expect(cf.command.mock.calls.map((c) => c[2][0])).toEqual(['d1', 'deploy', 'd1', 'deploy']);
    expect(JSON.stringify(progress)).not.toContain('private-');
  });
  it('stops before any write when R2 is off, then waits for it to be enabled', async () => {
    const root = await workspace(),
      command = vi.fn(async () => {});
    let enabled = false,
      polls = 0;
    const request: typeof fetch = async (target) => {
      const path = new URL(String(target)).pathname.split('/accounts/')[1]!.slice(32);
      if (path.endsWith('/settings'))
        return Response.json({ success: false, errors: [{ code: 10007 }] }, { status: 400 });
      if (path.startsWith('/r2/buckets')) {
        polls++;
        if (!enabled)
          return Response.json({ success: false, errors: [{ code: 10042 }] }, { status: 403 });
      }
      return Response.json({ success: true, result: [] });
    };
    await expect(
      runSetup(validateSetup(fields), { root, deploy: true, request, command }),
    ).rejects.toMatchObject({ code: 'r2_not_enabled' });
    expect(command).not.toHaveBeenCalled();
    const open = vi.fn(async (_url: string) => {}),
      progress = vi.fn();
    let sleeps = 0;
    await waitForR2(validateSetup(fields), {
      progress,
      open,
      request,
      sleep: async () => {
        if (++sleeps === 2) enabled = true;
      },
    });
    expect(open).toHaveBeenCalledWith(
      'https://dash.cloudflare.com/' + 'a'.repeat(32) + '/r2/overview',
    );
    expect(sleeps).toBe(2);
    expect(polls).toBe(3);
  });
  it('keeps keys after failed deploy and uses them on retry', async () => {
    const root = await workspace(),
      cf = cloud();
    await expect(
      runSetup(validateSetup(fields), {
        root,
        deploy: true,
        ...cf,
        command: async () => {
          throw new SetupError('Deploy failed.');
        },
      }),
    ).rejects.toThrow('Deploy failed');
    const saved = await readSetupState(join(root, '.sellerinfra'));
    expect(saved).toBeDefined();
    await runSetup(validateSetup(fields), { root, deploy: true, ...cf });
    expect(await readSetupState(join(root, '.sellerinfra'))).toEqual(saved);
    expect(cf.kv).toHaveLength(2);
    expect(cf.databases).toHaveLength(1);
  });
  it('refuses existing Workers without saved keys before any cloud write', async () => {
    const root = await workspace(),
      cf = cloud();
    cf.setWorker();
    await expect(runSetup(validateSetup(fields), { root, deploy: true, ...cf })).rejects.toThrow(
      'Restore its setup backup',
    );
    expect(cf.command).not.toHaveBeenCalled();
    expect(await readSetupState(join(root, '.sellerinfra'))).toBeUndefined();
    expect(cf.calls.every((c) => c.method === 'GET')).toBe(true);
  });
  it('stops on broken saved state and surfaces the service error message', async () => {
    const root = await workspace(),
      cf = cloud();
    await runSetup(validateSetup(fields), { root, deploy: false, ...cf });
    await writeFile(join(root, '.sellerinfra/secrets.json'), 'broken');
    await expect(runSetup(validateSetup(fields), { root, deploy: false, ...cf })).rejects.toThrow(
      'Cannot read setup keys',
    );
    const fresh = await workspace();
    await expect(
      runSetup(validateSetup(fields), {
        root: fresh,
        deploy: true,
        request: async () =>
          Response.json(
            { success: false, errors: [{ code: 10000, message: 'Authentication error' }] },
            { status: 403 },
          ),
      }),
    ).rejects.toThrow('codes 10000): Authentication error');
  });
  it('reuses an existing D1 database instead of creating another', async () => {
    const root = await workspace(),
      cf = cloud();
    await runSetup(validateSetup(fields), { root, deploy: false, ...cf });
    expect(cf.databases).toHaveLength(1);
    await runSetup(validateSetup(fields), { root, deploy: false, ...cf });
    expect(cf.databases).toHaveLength(1);
    expect(cf.calls.filter((c) => c.method === 'PUT')).toHaveLength(0);
    expect(cf.command).not.toHaveBeenCalled();
  });
  it('rejects bad Worker names and bad account IDs', () => {
    for (const change of [{ WORKER_NAME: 'a;drop' }, { CLOUDFLARE_ACCOUNT_ID: 'bad' }])
      expect(() => validateSetup({ ...fields, ...change })).toThrow(SetupError);
  });
  it('isolates each install and restores saved keys without sharing config files', async () => {
    const root = await workspace(),
      cf = cloud(),
      first = join(root, 'one'),
      second = join(root, 'two');
    await runSetup(validateSetup(fields), {
      root,
      stateDir: first,
      deploy: true,
      ...cf,
      command: async () => {},
    });
    const saved = (await readSetupState(first))!;
    await cp(first, second, { recursive: true });
    await runSetup(validateSetup(fields), {
      root,
      stateDir: second,
      deploy: true,
      ...cf,
      command: async () => {},
    });
    expect(await readSetupState(second)).toEqual(saved);
    await expect(
      runSetup(validateSetup({ ...fields, WORKER_NAME: 'other-install' }), {
        root,
        stateDir: second,
        deploy: true,
        ...cf,
      }),
    ).rejects.toThrow('different install');
    const other = join(root, 'other');
    await runSetup(validateSetup({ ...fields, WORKER_NAME: 'other-install' }), {
      root,
      stateDir: other,
      deploy: true,
      ...cf,
      command: async () => {},
    });
    const keys = (await readSetupState(other))!;
    expect(keys.TOKEN_ENC_KEY).not.toBe(saved.TOKEN_ENC_KEY);
    expect(cf.databases.map((d) => d.name)).toEqual(['sellerinfra-db', 'other-install-db']);
  });
  it('checks CLI settings without prompts, changes, or printing keys', async () => {
    const root = await workspace(),
      path = join(root, 'not-created');
    const env = { ...process.env, ...fields };
    const result = spawnSync(
      process.execPath,
      ['--import', 'tsx', 'scripts/deploy.ts', '--state-dir', path, '--check', '--json'],
      { encoding: 'utf8', env },
    );
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({ status: 'checked', stateDir: path });
    expect(result.stdout).not.toContain(fields.CLOUDFLARE_API_TOKEN);
    await expect(stat(path)).rejects.toMatchObject({ code: 'ENOENT' });
    const invalid = spawnSync(
      process.execPath,
      ['--import', 'tsx', 'scripts/deploy.ts', '--unknown'],
      { encoding: 'utf8', env },
    );
    expect(invalid.status).toBe(1);
    expect(invalid.stderr).toContain('Unknown option');
  });
  it('fails a concurrent call before reaching cloud or database services', async () => {
    const root = await workspace();
    const release = await lock(root, { realpath: false });
    try {
      await expect(deploy(fields, { stateDir: root })).rejects.toThrow('Another setup is running');
    } finally {
      await release();
    }
    expect(await readSetupState(root)).toBeUndefined();
  });
  it('finds existing KV resources after the first page', async () => {
    const root = await workspace(),
      cf = cloud();
    const options = { root, deploy: true, ...cf };
    await runSetup(validateSetup(fields), options);
    cf.kv.unshift(
      ...Array.from({ length: 100 }, (_, i) => ({ id: String(i), title: 'unrelated-' + i })),
    );
    const before = cf.calls.length;
    await runSetup(validateSetup(fields), options);
    const calls = cf.calls.slice(before);
    expect(calls.some((c) => c.path.includes('namespaces?per_page=100&page=2'))).toBe(true);
    expect(calls.filter((c) => c.method === 'POST' && !c.path.endsWith('/api/query'))).toHaveLength(
      0,
    );
    expect(cf.kv).toHaveLength(102);
    expect(cf.databases).toHaveLength(1);
  });
  it('builds the generated config from a state folder outside the source repo', async () => {
    const stateDir = await workspace(),
      cf = cloud();
    await runSetup(validateSetup(fields), {
      root: process.cwd(),
      stateDir,
      deploy: true,
      ...cf,
      command: async (_root, _input, args) => {
        if (args[0] !== 'deploy') return;
        const built = spawnSync(
          process.execPath,
          [
            'node_modules/wrangler/bin/wrangler.js',
            'deploy',
            '--config',
            args[2]!,
            '--secrets-file',
            args[4]!,
            '--dry-run',
            '--outdir',
            join(stateDir, 'bundle'),
          ],
          { encoding: 'utf8', env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } },
        );
        expect(built.status, built.stderr).toBe(0);
        expect(built.stdout).toContain('--dry-run: exiting now');
      },
    });
    expect((await stat(join(stateDir, 'bundle/index.js'))).size).toBeGreaterThan(0);
  });
  it('creates the first workers.dev subdomain after saving install keys', async () => {
    const root = await workspace(),
      cf = cloud();
    let created = false;
    const request: typeof fetch = async (target, init) => {
      if (String(target).endsWith('/workers/subdomain')) {
        if (init?.method === 'GET')
          return Response.json({ success: false, errors: [{ code: 10007 }] }, { status: 400 });
        expect(init?.method).toBe('PUT');
        expect(await readSetupState(join(root, '.sellerinfra'))).toBeDefined();
        const body = JSON.parse(String(init?.body));
        created = true;
        return Response.json({ success: true, result: { subdomain: body.subdomain } });
      }
      return cf.request(target, init);
    };
    const result = await runSetup(validateSetup(fields), {
      root,
      deploy: true,
      ...cf,
      request,
    });
    expect(created).toBe(true);
    expect(result.url).toBe(`https://sellerinfra.si-${fields.CLOUDFLARE_ACCOUNT_ID}.workers.dev`);
  });
  it('passes only the chosen Cloudflare credential into the deploy process', async () => {
    const root = await workspace(),
      cf = cloud();
    await mkdir(join(root, 'node_modules/wrangler/bin'), { recursive: true });
    await writeFile(
      join(root, 'node_modules/wrangler/bin/wrangler.js'),
      `
      const assert = require('node:assert/strict');
      assert.equal(process.env.CLOUDFLARE_API_TOKEN, 'private-cloudflare-token');
      assert.equal(process.env.CLOUDFLARE_API_KEY, undefined);
      assert.equal(process.env.CF_API_KEY, undefined);
      assert.equal(process.env.CF_API_TOKEN, undefined);
      assert.equal(process.argv[process.argv.indexOf('--env-file') + 1], require('node:os').devNull);
    `,
    );
    vi.stubEnv('CLOUDFLARE_API_KEY', 'old-global-key');
    vi.stubEnv('CF_API_KEY', 'old-alias-key');
    vi.stubEnv('CF_API_TOKEN', 'old-alias-token');
    try {
      const result = await runSetup(validateSetup(fields), {
        root,
        deploy: true,
        request: cf.request,
      });
      expect(result.url).toBe('https://sellerinfra.buyer.workers.dev');
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
