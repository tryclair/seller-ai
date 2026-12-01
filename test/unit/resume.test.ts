import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { installState } from '../../scripts/lib/browser-setup';
import { sourceHash, resumeDeployment } from '../../scripts/lib/resume';
import { privateWrite } from '../../scripts/lib/deploy';
const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});
describe('deploy resume', () => {
  it('reuses a finished deploy only after both database paths pass', async () => {
    const root = await mkdtemp(join(tmpdir(), 'sellerinfra-resume-'));
    roots.push(root);
    const state = await installState(root);
    state.sourceHash = 'same';
    state.deployedUrl = 'https://engine.example';
    await privateWrite(join(root, 'secrets.json'), {
      writerPassword: 'a'.repeat(64),
      readerPassword: 'b'.repeat(64),
      ADMIN_API_KEY: 'c'.repeat(64),
      TOKEN_ENC_KEY: Buffer.alloc(32).toString('base64'),
    });
    await privateWrite(join(root, 'result.json'), { status: 'deployed', url: state.deployedUrl });
    const request = vi.fn(async (target: any) =>
      String(target).endsWith('/api/accounts')
        ? Response.json([])
        : Response.json({ rows: [{ setup_check: 1 }] }),
    );
    expect(await resumeDeployment(state, root, 'new-code', request as typeof fetch)).toBeNull();
    expect(request).not.toHaveBeenCalled();
    expect(await resumeDeployment(state, root, 'same', request as typeof fetch)).toMatchObject({
      status: 'deployed',
    });
    expect(request).toHaveBeenCalledTimes(2);
    const failed = vi.fn(async () =>
      Response.json({ error: 'reader unavailable' }, { status: 503 }),
    );
    expect(await resumeDeployment(state, root, 'same', failed as typeof fetch)).toBeNull();
  });
  it('deploys again after a code or setting change', async () => {
    const root = await mkdtemp(join(tmpdir(), 'sellerinfra-fingerprint-'));
    roots.push(root);
    for (const dir of ['src', 'web', 'migrations', 'scripts']) await mkdir(join(root, dir));
    for (const file of [
      'src/index.ts',
      'web/app.tsx',
      'migrations/1.sql',
      'scripts/deploy.ts',
      'package-lock.json',
      'wrangler.jsonc',
    ])
      await writeFile(join(root, file), 'one');
    const before = await sourceHash(root, {});
    expect(await sourceHash(root, {})).toBe(before);
    await writeFile(join(root, 'src/index.ts'), 'two');
    expect(await sourceHash(root, {})).not.toBe(before);
    const afterCode = await sourceHash(root, {});
    await writeFile(join(root, 'web/app.tsx'), 'two');
    expect(await sourceHash(root, {})).not.toBe(afterCode);
    const changed = await sourceHash(root, {});
    expect(await sourceHash(root, { KEEPA_API_KEY: 'new-key' })).not.toBe(changed);
  });
});
