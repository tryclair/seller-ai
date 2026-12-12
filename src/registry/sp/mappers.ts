import { flatten } from '../types';
import type { Row, Account, Plan } from '../../types';
import { Temporal } from '@js-temporal/polyfill';
import { AppError } from '../../errors';
// Some marketplaces (IN, EU) write settlement dates day first: "20.11.2026" or
// "20.11.2026 18:30:00 UTC". Turn exactly those shapes into ISO; leave anything else
// as is so the column check still blocks formats we have not seen.
const DOTTED_DATE = /^(\d{2})\.(\d{2})\.(\d{4})(?:[ T](\d{2}):(\d{2}):(\d{2})( ?UTC)?)?$/;
function settlementDate(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const m = DOTTED_DATE.exec(value.trim());
  if (!m) return value;
  const [, day, month, year, hh, mm, ss, utc] = m;
  let date: string;
  try {
    date = Temporal.PlainDate.from(
      { year: +year, month: +month, day: +day },
      { overflow: 'reject' },
    ).toString();
  } catch {
    throw new AppError('invalid_date', 'Invalid source date.', 422);
  }
  if (hh === undefined) return date;
  if (+hh > 23 || +mm > 59 || +ss > 59)
    throw new AppError('invalid_date', 'Invalid source timestamp.', 422);
  return `${date}T${hh}:${mm}:${ss}${utc ? 'Z' : ''}`;
}
export function mapSettlement(raw: Row, a: Account): Row {
  const flat = flatten(raw);
  for (const key of ['posted_date', 'posted_date_time'])
    if (key in flat) flat[key] = settlementDate(flat[key]);
  let amount = flat.amount;
  if (typeof amount === 'string') {
    let text = amount.replace(/[ \u00a0\u202f]/g, '');
    if (text.includes(',')) {
      if (['DE', 'FR', 'IT', 'ES', 'NL', 'BE', 'PL', 'SE', 'BR', 'TR'].includes(a.country_code)) {
        if (!/^-?(?:\d+|\d{1,3}(?:\.\d{3})+),\d+$/.test(text))
          throw new AppError(
            'invalid_number',
            'Settlement amount does not match its marketplace number format.',
            422,
          );
        text = text.replaceAll('.', '').replace(',', '.');
      } else {
        if (!/^-?(?:\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})*,\d{3})(?:\.\d+)?$/.test(text))
          throw new AppError(
            'invalid_number',
            'Settlement amount does not match its marketplace number format.',
            422,
          );
        text = text.replaceAll(',', '');
      }
    }
    amount = text;
  }
  return { ...flat, amount };
}
export function mapOrders(raw: Row, _a: Account, plan: Plan): Row {
  const date = raw.purchase_date ?? raw['purchase-date'];
  return {
    ...raw,
    report_date: date
      ? Temporal.Instant.from(String(date))
          .toZonedDateTimeISO(plan.timezone)
          .toPlainDate()
          .toString()
      : undefined,
  };
}
export function mapReturn(raw: Row): Row {
  const r = flatten(raw);
  return {
    ...r,
    merchant_sku: r.merchant_sku ?? r.sku,
    return_event_id: r.return_event_id ?? r.amazon_rma_id ?? r.rma_id,
  };
}
export function mapSalesTraffic(raw: Row, _a: Account, plan: Plan): Row | null {
  if (typeof raw.date === 'string') {
    // An entry from salesAndTrafficByDate: Amazon's own record of the day the report covers.
    // The ASIN rows carry no date, so this is the only proof they hold one day.
    if (raw.date !== plan.window.start)
      throw new AppError(
        'outside_window',
        `Amazon returned ${raw.date} in the report for ${plan.window.start}.`,
        422,
      );
    return null;
  }
  return {
    ...raw,
    report_date: plan.window.start,
    ...((raw.salesByAsin as Row) ?? {}),
    ...((raw.trafficByAsin as Row) ?? {}),
  };
}
export function mapAnalytics(raw: Row): Row {
  const out: Row = { ...raw };
  for (const key of [
    'searchQueryData',
    'impressionData',
    'clickData',
    'cartAddData',
    'purchaseData',
  ])
    if (raw[key] && typeof raw[key] === 'object') Object.assign(out, raw[key]);
  return out;
}
