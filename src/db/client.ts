import { AppError } from '../errors';
import type { SqlDatabase, SqlResult, SqlStatement } from '../platform/types';
export type DB = SqlDatabase;
export type Binds = unknown[];
export const now = () => new Date().toISOString();
// JSON array for `IN (SELECT value FROM json_each(?))` and `FROM json_each(?)` clauses.
export const list = (values: readonly unknown[]) => JSON.stringify(values);
// D1 rejects an undefined binding. Treat it as NULL, which is what every caller means.
const bind = (db: DB, sql: string, binds: Binds) =>
  db.prepare(sql).bind(...binds.map((value) => (value === undefined ? null : value)));
export const stmt = (db: DB, sql: string, binds: Binds = []) => bind(db, sql, binds);
// $name placeholders bound from one object, so a shared value set serves many statements.
export function named(db: DB, sql: string, values: Record<string, unknown>) {
  const binds: unknown[] = [];
  const text = sql.replace(/\$([a-zA-Z_]\w*)/g, (_, name: string) => {
    if (!(name in values)) throw new Error('Unbound SQL value: ' + name);
    binds.push(values[name]);
    return '?';
  });
  return bind(db, text, binds);
}
export async function all<T = Record<string, unknown>>(
  db: DB,
  sql: string,
  binds: Binds = [],
): Promise<T[]> {
  return (await stmt(db, sql, binds).all<T>()).results;
}
export async function one<T = Record<string, unknown>>(
  db: DB,
  sql: string,
  binds: Binds = [],
): Promise<T | undefined> {
  return (await stmt(db, sql, binds).first<T>()) ?? undefined;
}
export async function run(db: DB, sql: string, binds: Binds = []): Promise<number> {
  return (await stmt(db, sql, binds).run()).meta.changes;
}
// D1 runs a batch as one transaction and rolls it back when a statement fails. A fence is a
// statement that fails when its condition is false: control_fence only accepts k=1.
export const fence = (db: DB, condition: string, binds: Binds = []) =>
  stmt(db, `INSERT INTO control_fence(k) SELECT 0 WHERE NOT (${condition})`, binds);
export async function batch<T = Record<string, unknown>>(
  db: DB,
  statements: SqlStatement[],
): Promise<SqlResult<T>[]> {
  try {
    return await db.batch<T>(statements);
  } catch (error) {
    if (/CHECK constraint failed: fence/.test(String(error)))
      throw new AppError('stale_claim', 'This attempt no longer owns the job.', 409);
    throw error;
  }
}
