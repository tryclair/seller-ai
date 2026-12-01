import { AppError } from './errors';
// The caller's address. Cloudflare sets cf-connecting-ip. The Node server overwrites the same
// header with the socket address, so a caller can never choose it.
export const clientIp = (request: Request) => request.headers.get('cf-connecting-ip') ?? 'local';
export const id = (prefix: string) => `${prefix}_${crypto.randomUUID().replaceAll('-', '')}`;
export function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  return (
    '{' +
    Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => JSON.stringify(k) + ':' + canonical(v))
      .join(',') +
    '}'
  );
}
export async function sha256(value: string | Uint8Array): Promise<string> {
  const bytes = typeof value === 'string' ? new TextEncoder().encode(value) : value;
  return Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as BufferSource)),
    (b) => b.toString(16).padStart(2, '0'),
  ).join('');
}
export function ident(value: string): string {
  if (!/^[a-z_][a-z0-9_]*$/.test(value))
    throw new AppError('invalid_identifier', 'Invalid database identifier.');
  return '"' + value + '"';
}
export const snake = (s: string) =>
  s
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[\s-]+/g, '_')
    .toLowerCase();
export function scalar(value: unknown, type: string): unknown {
  if (value === undefined || value === null || value === '') return null;
  if (type === 'jsonb') return value;
  if (type === 'boolean') {
    const text = String(value).toLowerCase();
    if (!['true', 'false', '1', '0'].includes(text))
      throw new AppError('invalid_boolean', 'Invalid source boolean.', 422);
    return text === 'true' || text === '1';
  }
  if (type === 'text') {
    if (typeof value === 'number' && !Number.isSafeInteger(value))
      throw new AppError('unsafe_id', 'Source ID lost precision.', 422);
    return String(value);
  }
  if (type === 'date') {
    const s = String(value).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s))
      throw new AppError('invalid_date', 'Invalid source date.', 422);
    return s;
  }
  if (type === 'timestamptz') {
    const d = new Date(String(value));
    if (!Number.isFinite(+d)) throw new AppError('invalid_date', 'Invalid source timestamp.', 422);
    return d.toISOString();
  }
  const s = String(value);
  if (!(type === 'bigint' ? /^-?\d+$/ : /^-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i).test(s))
    throw new AppError('invalid_number', 'Invalid numeric source field.', 422);
  if (type === 'bigint' && typeof value === 'number' && !Number.isSafeInteger(value))
    throw new AppError('unsafe_number', 'Source integer lost precision.', 422);
  return type === 'bigint' ? BigInt(s).toString() : s;
}
export async function boundedText(request: Request, limit: number): Promise<string> {
  if (Number(request.headers.get('content-length') ?? 0) > limit)
    throw new AppError('body_too_large', 'Request is too large.', 413);
  if (!request.body) return '';
  const reader = request.body.getReader(),
    decoder = new TextDecoder();
  const chunks: string[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > limit) throw new AppError('body_too_large', 'Request is too large.', 413);
      chunks.push(decoder.decode(value, { stream: true }));
    }
    chunks.push(decoder.decode());
    return chunks.join('');
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
export async function jsonBody(request: Request): Promise<Record<string, unknown>> {
  if (Number(request.headers.get('content-length') || 0) > 1024 * 1024)
    throw new AppError('body_too_large', 'Request is too large.', 413);
  const text = await boundedText(request, 1024 * 1024);
  if (new TextEncoder().encode(text).length > 1024 * 1024)
    throw new AppError('body_too_large', 'Request is too large.', 413);
  try {
    const value = JSON.parse(text);
    if (!value || Array.isArray(value) || typeof value !== 'object') throw 0;
    return value;
  } catch {
    throw new AppError('invalid_json', 'Expected a JSON object.');
  }
}
export function log(event: string, fields: Record<string, unknown> = {}) {
  console.log(JSON.stringify({ event, ...fields }));
}
