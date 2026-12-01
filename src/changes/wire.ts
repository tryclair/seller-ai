import { AppError } from '../errors';
import type { ItemResult } from './types';
// Shared wire helpers for the older Sponsored Brands (v3) and Sponsored Display APIs, which send ids
// as JSON numbers, write states in lower case, name predicates in camelCase, and answer per item.
export type Row = Record<string, unknown>;
// An Amazon id as a JSON number. Refused rather than rounded when a number cannot hold it exactly.
export function intId(v: unknown): number {
  const s = String(v ?? '');
  if (!/^\d{1,19}$/.test(s) || !Number.isSafeInteger(Number(s)))
    throw new AppError('bad_id', `The Amazon id ${s} cannot be sent to this API.`, 400);
  return Number(s);
}
export const lower = (state: unknown) => (state == null ? undefined : String(state).toLowerCase());
export const upper = (state: unknown) => (state == null ? null : String(state).toUpperCase());
// ASIN_PRICE_BETWEEN -> asinPriceBetween, and back.
export const camel = (type: string) =>
  type.toLowerCase().replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
export const snake = (type: string) =>
  /[a-z]/.test(type) ? type.replace(/([A-Z])/g, '_$1').toUpperCase() : type;
export const toCamel = (expression: { type: string; value?: string }[]) =>
  expression.map((p) => ({
    type: camel(p.type),
    ...(p.value !== undefined ? { value: p.value } : {}),
  }));
export const toSnake = (expression: unknown) =>
  ((expression ?? []) as { type: string; value?: unknown }[]).map((p) => ({
    type: snake(String(p.type)),
    ...(p.value !== undefined
      ? { value: typeof p.value === 'string' ? p.value : JSON.stringify(p.value) }
      : {}),
  }));
export const NOT_UNDERSTOOD =
  'Amazon’s answer was not understood, so this change is not counted as done.';
// Amazon's answer for one item in an array reply: SUCCESS with an id, or a code and its reason.
export function itemResult(answer: unknown, idKey: string): ItemResult {
  const a = answer as Row | undefined;
  if (!a || typeof a.code !== 'string') return { ok: false, message: NOT_UNDERSTOOD };
  if (a.code === 'SUCCESS')
    return { ok: true, ...(a[idKey] != null ? { id: String(a[idKey]) } : {}) };
  const why =
    a.description ?? a.details ?? (a.errors as { message?: string }[] | undefined)?.[0]?.message;
  return { ok: false, message: `${a.code}${why ? ': ' + String(why) : ''}` };
}
// The array replies are in request order, one entry per item.
export function arrayResults(data: unknown, count: number, idKey: string): ItemResult[] {
  // A single item may come back as a bare object.
  const list = Array.isArray(data)
    ? data
    : count === 1 && data && typeof data === 'object'
      ? [data]
      : [];
  return Array.from({ length: count }, (_, i) => itemResult(list[i], idKey));
}
