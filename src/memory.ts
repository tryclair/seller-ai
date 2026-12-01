import type { Env } from './types';
import { account } from './db/control';
import { localDate, addDays } from './planner/windows';
import { AppError } from './errors';
import { one } from './db/client';
// Per-account memory as Markdown files in the install's R2 bucket:
//   memory/<account>/profile.md          the user's business, goals, targets, costs, rules; from the user
//   memory/<account>/account.md          Claude's running summary of the account; from the data
//   memory/<account>/log/YYYY-MM-DD.md   one file per day; entries are appended
const PROFILE_LIMIT = 32 * 1024,
  DAY_LIMIT = 64 * 1024,
  ENTRY_LIMIT = 8 * 1024;
const base = (id: string) => `memory/${id}/`;
export const PROFILE_TEMPLATE = `# Account profile

## Business
- What we sell: not set
- Main goal: not set (growth, profit, or launch)

## Targets
- ACoS target: not set (default 30%)
- TACoS target: not set (default 10%)
- ROAS target: not set (default 4x)

## Costs
- COGS: not set
- Monthly ad budget: not set

## Priorities
- Hero products: not set
- Sale seasons: not set

## Preferences

## Notes
`;
export const ACCOUNT_TEMPLATE = `# Account summary

Updated: not yet

## At a glance
- Marketplaces and currency:
- Last 30 days: spend, ad sales, ACoS, TACoS, orders

## Products
- Top products by sales:

## Advertising
- Campaign setup:
- What works:
- What doesn't:

## Open issues

## Tried so far
`;
const ACCOUNT_LIMIT = 32 * 1024;
// The profile comes first: once an account has data, Claude asks the user about the business
// before analysing, so targets and costs are the user's, not defaults.
const hasData = async (env: Env, accountId: string) =>
  !!(await one(
    env.DB,
    "SELECT 1 FROM control_partitions WHERE account_id=? AND status='published' LIMIT 1",
    [accountId],
  ));
export async function readMemory(env: Env, accountId: string, days = 14) {
  const a = await account(env.DB, accountId);
  const profile = await env.RAW.get(base(a.id) + 'profile.md');
  const summary = await env.RAW.get(base(a.id) + 'account.md');
  const today = localDate(new Date().toISOString(), a.source_timezone);
  const span = Math.min(Math.max(Math.trunc(days), 0), 90);
  const log: { date: string; text: string }[] = [];
  for (let i = span - 1; i >= 0; i--) {
    const date = addDays(today, -i),
      day = await env.RAW.get(`${base(a.id)}log/${date}.md`);
    if (day) log.push({ date, text: await day.text() });
  }
  const synced = await hasData(env, a.id);
  return {
    accountId: a.id,
    today,
    profile: profile ? await profile.text() : PROFILE_TEMPLATE,
    profileSaved: !!profile,
    account: summary ? await summary.text() : ACCOUNT_TEMPLATE,
    accountSaved: !!summary,
    log,
    nextStep:
      !profile && synced
        ? 'No profile yet and data has synced. Before any analysis, interview the user and save the profile with memory_save_profile (see the server instructions). Then write the account summary with memory_save_account.'
        : !summary && synced
          ? 'No account summary yet. After your first look at the data, write it with memory_save_account.'
          : null,
  };
}
export async function readLog(env: Env, accountId: string, from: string, to: string) {
  const a = await account(env.DB, accountId);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to)
    throw new AppError('invalid_window', 'Use dates as YYYY-MM-DD with from on or before to.');
  const log: { date: string; text: string }[] = [];
  for (let date = from, n = 0; date <= to && n < 366; date = addDays(date, 1), n++) {
    const day = await env.RAW.get(`${base(a.id)}log/${date}.md`);
    if (day) log.push({ date, text: await day.text() });
  }
  return { accountId: a.id, from, to, log };
}
export async function appendLog(env: Env, accountId: string, entry: string) {
  const a = await account(env.DB, accountId),
    text = entry.trim();
  if (!text) throw new AppError('empty_entry', 'Write a short summary to log.');
  if (text.length > ENTRY_LIMIT)
    throw new AppError('entry_too_large', 'Keep a log entry under 8 KB. Summarise it.', 413);
  const now = new Date().toISOString(),
    date = localDate(now, a.source_timezone),
    key = `${base(a.id)}log/${date}.md`;
  const current = await env.RAW.get(key);
  const before = current ? await current.text() : `# ${date}\n`;
  const time = new Intl.DateTimeFormat('en-GB', {
    timeZone: a.source_timezone,
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(now));
  const next = `${before.trimEnd()}\n\n## ${time}\n${text}\n`;
  if (next.length > DAY_LIMIT)
    throw new AppError('log_full', "Today's log is full. Summarise instead of adding detail.", 413);
  await env.RAW.put(key, next, { httpMetadata: { contentType: 'text/markdown' } });
  return { accountId: a.id, date, time };
}
export async function saveAccount(env: Env, accountId: string, markdown: string) {
  const a = await account(env.DB, accountId),
    text = markdown.trim() + '\n';
  if (text.length > ACCOUNT_LIMIT)
    throw new AppError('summary_too_large', 'Keep the account summary under 32 KB.', 413);
  await env.RAW.put(base(a.id) + 'account.md', text, {
    httpMetadata: { contentType: 'text/markdown' },
  });
  return { accountId: a.id, bytes: text.length };
}
export async function saveProfile(env: Env, accountId: string, markdown: string) {
  const a = await account(env.DB, accountId),
    text = markdown.trim() + '\n';
  if (text.length > PROFILE_LIMIT)
    throw new AppError('profile_too_large', 'Keep the profile under 32 KB.', 413);
  await env.RAW.put(base(a.id) + 'profile.md', text, {
    httpMetadata: { contentType: 'text/markdown' },
  });
  return { accountId: a.id, bytes: text.length };
}
