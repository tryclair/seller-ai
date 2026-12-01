import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  installState,
  saveInstall,
  withInstallLock,
  licenseKey,
} from '../../scripts/lib/browser-setup';

const LICENSE = 'si_' + 'k'.repeat(43);
const folders: string[] = [];
async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), 'sellerinfra-install-'));
  folders.push(dir);
  const state = await installState(dir);
  return { dir, state };
}
afterEach(async () => {
  for (const dir of folders.splice(0)) await rm(dir, { recursive: true, force: true });
});
describe('install state', () => {
  it('keeps the install private and strips keys from the retired Clair link', async () => {
    const { dir, state } = await fixture();
    expect(state.clairApiUrl).toBe('https://api.tryclair.com');
    expect((await stat(join(dir, 'install.json'))).mode & 0o777).toBe(0o600);
    await saveInstall(dir, {
      ...state,
      clairApiUrl: 'https://app.tryclair.com',
      clairUrl: 'https://app.tryclair.com',
      secret: 'x',
      runtimeSecret: 'y',
      claim: 'z',
      databaseUrl: 'postgresql://old',
      supabase: { name: 'old' },
    } as never);
    const fixed = await installState(dir);
    expect(fixed).toEqual({ ...state, clairApiUrl: 'https://api.tryclair.com' });
  });
  it('allows another Clair host before deploy and pins it after', async () => {
    const { dir, state } = await fixture();
    expect((await installState(dir, 'https://clair.example.com')).clairApiUrl).toBe(
      'https://clair.example.com',
    );
    state.clairApiUrl = 'https://clair.example.com';
    state.deployedUrl = 'https://engine.example';
    await saveInstall(dir, state);
    await expect(installState(dir, 'https://other.example.com')).rejects.toThrow(
      'deployed against another Clair',
    );
  });
  it('locks concurrent setup calls and releases the lock after a failure', async () => {
    const { dir } = await fixture();
    await withInstallLock(dir, async () => {
      await expect(withInstallLock(dir, async () => {})).rejects.toThrow('Another setup');
    });
    await expect(
      withInstallLock(dir, async () => {
        throw new Error('stopped');
      }),
    ).rejects.toThrow('stopped');
    await expect(withInstallLock(dir, async () => 42)).resolves.toBe(42);
  });
  it('asks for the license key once and reuses it', async () => {
    const { dir, state } = await fixture();
    const ask = vi
      .fn()
      .mockResolvedValueOnce('nope')
      .mockResolvedValueOnce(LICENSE + ' ');
    const progress = vi.fn();
    expect(await licenseKey(state, dir, undefined, { interactive: true, progress, ask })).toBe(
      LICENSE,
    );
    expect(ask).toHaveBeenCalledTimes(2);
    expect(progress.mock.calls[0]![0]).toContain('si_');
    const reloaded = await installState(dir),
      again = vi.fn();
    expect(reloaded.license).toBe(LICENSE);
    expect(
      await licenseKey(reloaded, dir, undefined, { interactive: false, progress, ask: again }),
    ).toBe(LICENSE);
    expect(again).not.toHaveBeenCalled();
    await expect(
      licenseKey(reloaded, dir, 'bad-key', { interactive: true, progress, ask: again }),
    ).rejects.toThrow('looks wrong');
  });
});
