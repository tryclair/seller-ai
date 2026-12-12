import { pausedSince } from '../control/pause';
import type { Env } from '../types';
import { all, one, now } from '../db/client';
import { getJob } from '../registry';
import { reportName } from '../mcp/summary';
import { account } from '../db/control';
import { AppError } from '../errors';
// Read-only views behind the setup page. Everything here is phrased for a non-technical owner.
interface JobRow {
  account_id: string;
  job: string;
  enabled: number;
  status: string | null;
  step: string | null;
  cursor_end: string | null;
  next_due_at: string | null;
  last_success_at: string | null;
  blocked_reason: string | null;
  active_run_id: string | null;
}
type State = 'ok' | 'running' | 'queued' | 'retrying' | 'waiting' | 'attention' | 'off';
const ATTENTION: Record<string, string> = {
  needs_reauth: 'Amazon needs you to approve access again',
  account_blocked: 'Account is paused or needs Amazon approval again',
  authorization_failed: 'Amazon needs you to approve access again',
  access_denied: 'Amazon does not give this account access to this report',
  license_invalid: 'Your Sellerinfra license is not active',
};
export const sourceOf = (job: string) => {
  const j = getJob(job);
  return j.accountKind === 'seller'
    ? 'Seller Central'
    : j.accountKind === 'vendor'
      ? 'Vendor Central'
      : 'Advertising';
};
const dayBefore = (date: string) =>
  new Date(+new Date(date + 'T00:00:00Z') - 86400000).toISOString().slice(0, 10);
export function jobState(row: JobRow, days: number): { state: State; label: string } {
  const job = getJob(row.job);
  if (!row.enabled)
    return {
      state: 'off',
      label: job.provider === 'keepa' ? 'Off · add a Keepa key in Integrations' : 'Off',
    };
  if (row.blocked_reason) {
    if (job.blockedReason) return { state: 'off', label: 'Not available yet' };
    if (row.blocked_reason.startsWith('waiting_for_source:'))
      return { state: 'waiting', label: 'Waiting for another report' };
    return {
      state: 'attention',
      label: ATTENTION[row.blocked_reason] ?? 'Needs a fix from support',
    };
  }
  if (
    row.active_run_id &&
    (row.status === 'running' || row.status === 'waiting' || row.status === 'queued')
  )
    return {
      state: 'running',
      label: row.step === 'waiting_for_amazon' ? 'Waiting for Amazon' : 'Downloading',
    };
  if (row.status === 'failed') return { state: 'retrying', label: 'Retrying on its own' };
  if (!days) return { state: 'queued', label: 'Starting soon' };
  if (row.next_due_at && row.next_due_at <= now()) return { state: 'queued', label: 'Queued' };
  return { state: 'ok', label: 'Up to date' };
}
async function jobs(env: Env, accountId?: string) {
  const rows = await all<JobRow>(
    env.DB,
    'SELECT * FROM sync_status WHERE (? IS NULL OR account_id=?) ORDER BY account_id,job',
    [accountId ?? null, accountId ?? null],
  );
  const counts = await all<{
    account_id: string;
    job: string;
    days: number;
    first: string | null;
    rows: number;
  }>(
    env.DB,
    "SELECT account_id,job,count(*) AS days,min(CASE WHEN partition_key GLOB '[0-9][0-9][0-9][0-9]-*' THEN partition_key END) AS first,coalesce(sum(row_count),0) AS rows FROM control_partitions WHERE status='published' AND (? IS NULL OR account_id=?) GROUP BY account_id,job",
    [accountId ?? null, accountId ?? null],
  );
  const byKey = new Map(counts.map((c) => [c.account_id + ':' + c.job, c]));
  return rows.map((r) => {
    const c = byKey.get(r.account_id + ':' + r.job),
      days = Number(c?.days ?? 0),
      job = getJob(r.job);
    return {
      accountId: r.account_id,
      job: r.job,
      name: reportName(r.job),
      source: sourceOf(r.job),
      ...jobState(r, days),
      days,
      first: c?.first ?? null,
      rows: Number(c?.rows ?? 0),
      through: r.cursor_end ? dayBefore(r.cursor_end) : null,
      nextRun: r.next_due_at,
      lastSuccess: r.last_success_at,
    };
  });
}
export async function accountsView(env: Env) {
  const accounts = await all<Record<string, string>>(
    env.DB,
    'SELECT * FROM accounts ORDER BY business_key,kind,country_code',
  );
  const list = await jobs(env);
  return accounts.map((a) => {
    const mine = list.filter((j) => j.accountId === a.id && j.state !== 'off');
    const total = mine.length,
      done = mine.filter((j) => j.state === 'ok').length;
    const attention =
      a.status === 'needs_reauth'
        ? 'Amazon needs you to approve access again'
        : a.status === 'paused'
          ? 'Paused'
          : mine.find((j) => j.state === 'attention')?.label;
    return {
      id: a.id,
      name: a.name || a.business_key,
      businessKey: a.business_key,
      kind: a.kind,
      type:
        a.kind === 'ads'
          ? 'Advertising'
          : a.kind === 'seller'
            ? 'Seller Central'
            : 'Vendor Central',
      country: a.country_code,
      currency: a.currency_code,
      status: attention ? 'attention' : done === total ? 'ok' : 'syncing',
      label:
        attention ??
        (done === total ? 'Up to date' : `First download · ${done} of ${total} reports done`),
    };
  });
}
export async function dataView(env: Env, accountId?: string) {
  if (accountId) await account(env.DB, accountId);
  return { reports: await jobs(env, accountId), pausedSince: await pausedSince(env.DB) };
}
const DAY_FILE = /^\d{4}-\d{2}-\d{2}\.md$/;
export async function memoryFiles(env: Env, accountId: string) {
  const a = await account(env.DB, accountId);
  const [profile, summary] = await Promise.all([
    env.RAW.head(`memory/${a.id}/profile.md`),
    env.RAW.head(`memory/${a.id}/account.md`),
  ]);
  const days: string[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 20; page++) {
    const listed = await env.RAW.list({ prefix: `memory/${a.id}/log/`, cursor, limit: 1000 });
    for (const o of listed.objects) {
      const name = o.key.split('/').pop()!;
      if (DAY_FILE.test(name)) days.push(name);
    }
    if (!listed.truncated) break;
    cursor = listed.cursor;
  }
  return { profile: !!profile, account: !!summary, days: days.sort().reverse() };
}
export async function memoryFile(env: Env, accountId: string, name: string) {
  const a = await account(env.DB, accountId);
  const top = name === 'profile.md' || name === 'account.md';
  if (!top && !DAY_FILE.test(name))
    throw new AppError('unknown_file', 'That memory file does not exist.', 404);
  const key = top ? `memory/${a.id}/${name}` : `memory/${a.id}/log/${name}`;
  const object = await env.RAW.get(key);
  if (!object) throw new AppError('unknown_file', 'That memory file does not exist yet.', 404);
  return { name, text: await object.text(), updated: object.uploaded.toISOString() };
}
// Last 30 days for the charts on the Accounts page: ad spend and attributed sales for ads accounts,
// ordered sales for seller accounts. Each window ends on the account's own latest day, and missing
// days stay missing rather than becoming zero.
interface TrendRow {
  account_id: string;
  currency: string;
  date: string;
  spend: number;
  sales: number;
}
export async function trendsView(env: Env) {
  const [ads, sales] = await Promise.all([
    all<TrendRow>(
      env.DB,
      `WITH last AS (SELECT account_id, max(report_date) AS d FROM ads_daily GROUP BY account_id)
       SELECT a.account_id, a.currency_code AS currency, a.report_date AS date,
              coalesce(sum(a.spend),0) AS spend, coalesce(sum(a.sales),0) AS sales
       FROM ads_daily a JOIN last l ON l.account_id=a.account_id
       WHERE a.report_date > date(l.d, '-30 days')
       GROUP BY a.account_id, a.report_date ORDER BY a.account_id, a.report_date`,
    ),
    all<TrendRow>(
      env.DB,
      `WITH last AS (SELECT account_id, max(report_date) AS d FROM sales_daily GROUP BY account_id)
       SELECT s.account_id, s.currency_code AS currency, s.report_date AS date, 0 AS spend,
              coalesce(sum(s.ordered_product_sales_amount),0) AS sales
       FROM sales_daily s JOIN last l ON l.account_id=s.account_id
       WHERE s.report_date > date(l.d, '-30 days')
       GROUP BY s.account_id, s.report_date ORDER BY s.account_id, s.report_date`,
    ),
  ]);
  const out: Record<
    string,
    {
      currency: string;
      metric: 'ads' | 'sales';
      points: { date: string; spend: number; sales: number }[];
    }
  > = {};
  for (const [metric, rows] of [
    ['ads', ads],
    ['sales', sales],
  ] as const)
    for (const r of rows) {
      const t = (out[r.account_id] ??= { currency: r.currency, metric, points: [] });
      t.points.push({ date: r.date, spend: Number(r.spend), sales: Number(r.sales) });
    }
  return out;
}
