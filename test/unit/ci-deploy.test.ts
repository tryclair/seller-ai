import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { ciDeploy, inWorkersBuilds, type Wrangler } from '../../scripts/lib/ci-deploy';
import { SetupError } from '../../scripts/lib/deploy';

function fake(existing: string[], fail?: 'migrate' | 'deploy') {
  const calls: string[][] = [];
  const files: { path: string; body: Record<string, string> }[] = [];
  const wrangler: Wrangler = (args) => {
    calls.push(args);
    if (fail === 'migrate' && args[0] === 'd1') throw new Error('boom');
    if (fail === 'deploy' && args[0] === 'deploy') throw new Error('boom');
    if (args[0] === 'secret' && args[1] === 'list')
      return JSON.stringify(existing.map((name) => ({ name, type: 'secret_text' })));
    if (args[0] === 'secret' && args[1] === 'bulk')
      files.push({ path: args[2]!, body: JSON.parse(readFileSync(args[2]!, 'utf8')) });
    return '';
  };
  return { wrangler, calls, files };
}
describe('Workers Builds deploy', () => {
  it('runs only when Workers Builds says so', () => {
    expect(inWorkersBuilds({ WORKERS_CI: '1' })).toBe(true);
    expect(inWorkersBuilds({ CI: 'true' })).toBe(false);
    expect(inWorkersBuilds({})).toBe(false);
  });
  it('sets all three keys on the first deploy, in order after migrate and deploy', async () => {
    const f = fake([]);
    const lines: string[] = [];
    expect((await ciDeploy(f.wrangler, (l) => lines.push(l))).set).toEqual([
      'TOKEN_ENC_KEY',
      'ADMIN_API_KEY',
      'MCP_ACCESS_KEY',
    ]);
    expect(f.calls.map((c) => c.slice(0, 2).join(' '))).toEqual([
      'd1 migrations',
      'deploy',
      'secret list',
      'secret bulk',
    ]);
    const body = f.files[0]!.body;
    expect(Buffer.from(body.TOKEN_ENC_KEY!, 'base64')).toHaveLength(32);
    // No key value is printed, and the temp file is gone.
    for (const value of Object.values(body)) expect(lines.join('\n')).not.toContain(value);
    expect(existsSync(f.files[0]!.path)).toBe(false);
  });
  it('sets nothing on a redeploy and only what is missing otherwise', async () => {
    const again = fake(['TOKEN_ENC_KEY', 'ADMIN_API_KEY', 'MCP_ACCESS_KEY']);
    expect((await ciDeploy(again.wrangler, () => {})).set).toEqual([]);
    expect(again.calls.some((c) => c[1] === 'bulk')).toBe(false);
    const one = fake(['TOKEN_ENC_KEY', 'ADMIN_API_KEY']);
    expect((await ciDeploy(one.wrangler, () => {})).set).toEqual(['MCP_ACCESS_KEY']);
    expect(Object.keys(one.files[0]!.body)).toEqual(['MCP_ACCESS_KEY']);
  });
  it('stops before deploy when migrations fail', async () => {
    const f = fake([], 'migrate');
    await expect(ciDeploy(f.wrangler, () => {})).rejects.toThrow(/migrations failed/);
    expect(f.calls.some((c) => c[0] === 'deploy')).toBe(false);
  });
  it('explains a failed deploy and sets no keys', async () => {
    const f = fake([], 'deploy');
    const error = await ciDeploy(f.wrangler, () => {}).catch((e: unknown) => e);
    // A SetupError, so the deploy script prints this message instead of a generic one.
    expect(error).toBeInstanceOf(SetupError);
    expect(String(error)).toMatch(/Workers Paid plan and R2/);
    expect(f.calls.some((c) => c[0] === 'secret')).toBe(false);
  });
});
