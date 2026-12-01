import { beforeEach, describe, expect, it } from 'vitest';
import { env as bindings } from 'cloudflare:test';
import { fakeEnv, insertAccount, resetDB, sampleAccount } from '../helpers';
import {
  appendLog,
  readLog,
  readMemory,
  saveAccount,
  saveProfile,
  ACCOUNT_TEMPLATE,
  PROFILE_TEMPLATE,
} from '../../src/memory';
import { run } from '../../src/db/client';
describe('account memory', () => {
  let env = fakeEnv(bindings.DB);
  beforeEach(async () => {
    // A fresh in-memory bucket per test, so memory files from one test never leak into the next.
    env = fakeEnv(bindings.DB);
    await resetDB(env);
    await insertAccount(env);
  });
  it('starts from a template, keeps a saved profile, and appends day-wise log entries', async () => {
    const first = await readMemory(env, sampleAccount.id);
    expect(first.profile).toBe(PROFILE_TEMPLATE);
    expect(first.profileSaved).toBe(false);
    expect(first.log).toEqual([]);
    await saveProfile(
      env,
      sampleAccount.id,
      PROFILE_TEMPLATE.replace('not set (default 30%)', '25%'),
    );
    const a = await appendLog(
      env,
      sampleAccount.id,
      'Checked wasted spend: ₹7,306 across 102 campaigns.',
    );
    await appendLog(env, sampleAccount.id, 'User approved 12 negatives.');
    const memory = await readMemory(env, sampleAccount.id);
    expect(memory.profile).toContain('ACoS target: 25%');
    expect(memory.log).toHaveLength(1);
    expect(memory.log[0]!.date).toBe(a.date);
    expect(memory.log[0]!.text).toMatch(
      /^# \d{4}-\d{2}-\d{2}\n\n## \d{2}:\d{2}\nChecked wasted spend.*\n\n## \d{2}:\d{2}\nUser approved 12 negatives\.\n$/s,
    );
    expect((await readLog(env, sampleAccount.id, a.date, a.date)).log).toHaveLength(1);
  });
  it('asks for the profile first once data has synced, then for the account summary', async () => {
    const before = await readMemory(env, sampleAccount.id);
    expect(before.nextStep).toBeNull();
    expect(before.account).toBe(ACCOUNT_TEMPLATE);
    expect(before.accountSaved).toBe(false);
    await run(
      env.DB,
      "INSERT INTO control_partitions(account_id,job,partition_key,status,row_count) VALUES(?,'ads_sp_campaign','2026-10-20','published',40)",
      [sampleAccount.id],
    );
    expect((await readMemory(env, sampleAccount.id)).nextStep).toMatch(/interview the user/);
    await saveProfile(
      env,
      sampleAccount.id,
      PROFILE_TEMPLATE.replace('Main goal: not set', 'Main goal: profit'),
    );
    expect((await readMemory(env, sampleAccount.id)).nextStep).toMatch(/memory_save_account/);
    await saveAccount(
      env,
      sampleAccount.id,
      ACCOUNT_TEMPLATE.replace('Updated: not yet', 'Updated: 2026-10-24'),
    );
    const after = await readMemory(env, sampleAccount.id);
    expect(after).toMatchObject({ profileSaved: true, accountSaved: true, nextStep: null });
    expect(after.account).toContain('Updated: 2026-10-24');
    await expect(saveAccount(env, sampleAccount.id, 'x'.repeat(40000))).rejects.toMatchObject({
      code: 'summary_too_large',
    });
  });
  it('rejects unknown accounts, empty entries, and oversized input', async () => {
    await expect(readMemory(env, 'acct_missing')).rejects.toMatchObject({
      code: 'account_not_found',
    });
    await expect(appendLog(env, sampleAccount.id, '  ')).rejects.toMatchObject({
      code: 'empty_entry',
    });
    await expect(appendLog(env, sampleAccount.id, 'x'.repeat(9000))).rejects.toMatchObject({
      code: 'entry_too_large',
    });
    await expect(saveProfile(env, sampleAccount.id, 'x'.repeat(40000))).rejects.toMatchObject({
      code: 'profile_too_large',
    });
  });
});
