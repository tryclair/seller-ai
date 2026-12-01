import type { KeyValue } from '../types';
import type { NodeSql } from './sql';

// KeyValue on the platform_kv table. Expired keys read as missing and are swept by the timer.
type Row = { key: string; value: string; expires_at: number | null };
export class TableKV implements KeyValue {
  constructor(
    private db: NodeSql,
    readonly ns: string,
    private clock: () => number = Date.now,
  ) {}
  private nowSec() {
    return Math.floor(this.clock() / 1000);
  }
  get(key: string): Promise<string | null>;
  get(key: string, type: 'text'): Promise<string | null>;
  get<T>(key: string, type: 'json'): Promise<T | null>;
  get<T>(key: string, options: { type: 'json' }): Promise<T | null>;
  async get<T>(key: string, type?: 'text' | 'json' | { type: 'json' | 'text' }) {
    const row = (await this.db
      .prepare(
        'SELECT value FROM platform_kv WHERE ns=? AND key=? AND (expires_at IS NULL OR expires_at>?)',
      )
      .bind(this.ns, key, this.nowSec())
      .first<Row>()) as Row | null;
    if (!row) return null;
    const kind = typeof type === 'object' ? type.type : type;
    return kind === 'json' ? (JSON.parse(row.value) as T) : row.value;
  }
  async put(key: string, value: string, options: { expirationTtl?: number } = {}) {
    const expires = options.expirationTtl ? this.nowSec() + options.expirationTtl : null;
    await this.db
      .prepare(
        'INSERT INTO platform_kv(ns,key,value,expires_at) VALUES(?,?,?,?) ON CONFLICT(ns,key) DO UPDATE SET value=excluded.value,expires_at=excluded.expires_at',
      )
      .bind(this.ns, key, String(value), expires)
      .run();
  }
  async delete(key: string) {
    await this.db.prepare('DELETE FROM platform_kv WHERE ns=? AND key=?').bind(this.ns, key).run();
  }
  async list(options: { prefix?: string; cursor?: string; limit?: number } = {}) {
    const limit = Math.min(Math.max(options.limit ?? 1000, 1), 1000);
    const { results } = await this.db
      .prepare(
        'SELECT key,expires_at FROM platform_kv WHERE ns=? AND substr(key,1,length(?))=? AND key>? AND (expires_at IS NULL OR expires_at>?) ORDER BY key LIMIT ?',
      )
      .bind(
        this.ns,
        options.prefix ?? '',
        options.prefix ?? '',
        options.cursor ?? '',
        this.nowSec(),
        limit + 1,
      )
      .all<Row>();
    const page = results.slice(0, limit),
      complete = results.length <= limit;
    return {
      keys: page.map((r) => ({
        name: r.key,
        ...(r.expires_at ? { expiration: r.expires_at } : {}),
      })),
      list_complete: complete,
      cursor: complete ? undefined : page[page.length - 1]!.key,
    };
  }
  async sweep() {
    await this.db
      .prepare('DELETE FROM platform_kv WHERE expires_at IS NOT NULL AND expires_at<=?')
      .bind(this.nowSec())
      .run();
  }
}
