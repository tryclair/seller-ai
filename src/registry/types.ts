import type { Account, Column, Part, Plan, ReportJob, Row } from '../types';
import { AppError } from '../errors';
import { scalar, snake } from '../util';
export type { ReportJob } from '../types';
export const c = (type: Column['type'], ...source: string[]): Column => ({ type, source });
export function get(raw: Row, path: string): unknown {
  return path
    .split('.')
    .reduce<unknown>((v, k) => (v && typeof v === 'object' ? (v as Row)[k] : undefined), raw);
}
export function flatten(raw: Row, prefix = '', out: Row = {}): Row {
  for (const [k, v] of Object.entries(raw)) {
    const key = prefix + snake(k);
    if (v && typeof v === 'object' && !Array.isArray(v)) flatten(v as Row, key + '_', out);
    else out[key] = v;
  }
  return out;
}
export function mapColumns(
  columns: Record<string, Column>,
  key: string[],
  raw: Row,
  account: Account,
  plan: Plan,
  part: Part,
  ordinal: number,
): Row {
  const flat = flatten(raw),
    result: Row = { account_id: account.id };
  const aliases: Row = {
    currency: account.currency_code,
    country: account.country_code,
    report_date: raw.date ?? raw.report_date,
    period_start: plan.window.start,
    period_end: plan.window.end,
    report_period: 'WEEK',
    distributor_view: part.distributorView,
    source_line: String(ordinal),
    settlement_id: raw.settlement_id ?? raw['settlement-id'],
  };
  for (const [name, col] of Object.entries(columns)) {
    let value: unknown;
    for (const source of col.source ?? [name]) {
      value = get(raw, source) ?? flat[snake(source)] ?? aliases[source];
      if (value !== undefined && value !== null && value !== '') break;
    }
    if (value === undefined || value === null || value === '') value = aliases[name];
    result[name] = scalar(value, col.type);
    if ((col.required || key.includes(name)) && (result[name] === null || result[name] === ''))
      throw new AppError('missing_required_field', `${name} is required for this report.`, 422);
  }
  if (result.currency && result.currency !== account.currency_code)
    throw new AppError(
      'currency_mismatch',
      'Source currency does not match this marketplace account.',
      422,
    );
  return result;
}
export function defineJob(
  input: Omit<ReportJob, 'map'> & {
    mapper?: (raw: Row, account: Account, plan: Plan, part: Part, ordinal: number) => Row | null;
  },
): ReportJob {
  const { mapper, ...job } = input;
  for (const key of job.key) {
    if (!job.columns[key]) throw new Error(`Missing key ${job.name}.${key}`);
    job.columns[key]!.required = true;
  }
  return {
    ...job,
    map: (raw, a, p, part, n) => {
      const row = mapper ? mapper(raw, a, p, part, n) : raw;
      return row === null ? null : mapColumns(job.columns, job.key, row, a, p, part, n);
    },
  };
}
