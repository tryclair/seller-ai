import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { Worker } from 'node:worker_threads';
import type { SqlDatabase, SqlResult, SqlStatement } from '../types';

// SqlDatabase on node:sqlite, answering in D1's shapes. node:sqlite is synchronous, so a batch
// runs start to finish with nothing else in between, inside BEGIN IMMEDIATE ... COMMIT.
type Value = null | number | bigint | string | Uint8Array;
const toValue = (v: unknown): Value => {
  if (v === undefined || v === null) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'number' || typeof v === 'bigint' || typeof v === 'string') return v;
  if (v instanceof Uint8Array) return v;
  if (v instanceof ArrayBuffer) return new Uint8Array(v);
  return String(v);
};
const plain = <T>(row: unknown) => ({ ...(row as object) }) as T;
const QUERY_MS = 30_000;

class Statement implements SqlStatement {
  constructor(
    private db: NodeSql,
    readonly sql: string,
    readonly values: Value[] = [],
  ) {}
  bind(...values: unknown[]): SqlStatement {
    return new Statement(this.db, this.sql, values.map(toValue));
  }
  prepared(): StatementSync {
    return this.db.handle.prepare(this.sql);
  }
  runSync<T>(): SqlResult<T> {
    const st = this.prepared();
    // A statement that returns rows (SELECT, or a write with RETURNING) is read with all().
    if (st.columns().length) {
      const results = st.all(...this.values).map((r) => plain<T>(r));
      return { results, success: true, meta: { changes: this.db.changes() } };
    }
    const info = st.run(...this.values);
    return {
      results: [],
      success: true,
      meta: { changes: Number(info.changes), last_row_id: Number(info.lastInsertRowid) },
    };
  }
  async all<T>() {
    return this.runSync<T>();
  }
  async run<T>() {
    return this.runSync<T>();
  }
  async first<T>() {
    const row = this.prepared().get(...this.values);
    return row ? plain<T>(row) : null;
  }
  // Only user SQL (executeQuery) reads raw rows. It runs on a read-only connection in a worker
  // thread with a time limit, so a slow query cannot stall the server or the runner.
  async raw<T>(_options: { columnNames: true }): Promise<[string[], ...T[]]> {
    if (this.db.path === ':memory:') {
      const st = this.prepared();
      st.setReturnArrays(true);
      return [st.columns().map((c) => c.name), ...(st.all(...this.values) as T[])];
    }
    return readInWorker<T>(this.db.path, this.sql, this.values);
  }
}

const WORKER = `
const { DatabaseSync } = require('node:sqlite');
const { workerData, parentPort } = require('node:worker_threads');
try {
  const db = new DatabaseSync(workerData.path, { readOnly: true });
  db.exec('PRAGMA busy_timeout=5000');
  const st = db.prepare(workerData.sql);
  st.setReturnArrays(true);
  parentPort.postMessage({ ok: [st.columns().map((c) => c.name), ...st.all(...workerData.values)] });
} catch (error) {
  parentPort.postMessage({ error: String(error && error.message || error) });
}`;
function readInWorker<T>(path: string, sql: string, values: Value[]) {
  return new Promise<[string[], ...T[]]>((resolve, reject) => {
    const worker = new Worker(WORKER, { eval: true, workerData: { path, sql, values } });
    const timer = setTimeout(() => {
      void worker.terminate();
      reject(new Error('Query timeout: the query ran longer than 30 seconds.'));
    }, QUERY_MS);
    worker.once('message', (m: { ok?: [string[], ...T[]]; error?: string }) => {
      clearTimeout(timer);
      void worker.terminate();
      if (m.ok) resolve(m.ok);
      else reject(new Error(m.error));
    });
    worker.once('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
  });
}

export class NodeSql implements SqlDatabase {
  readonly handle: DatabaseSync;
  constructor(readonly path: string) {
    this.handle = new DatabaseSync(path);
    this.handle.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;');
  }
  changes() {
    return Number((this.handle.prepare('SELECT changes() AS n').get() as { n: number }).n);
  }
  prepare(sql: string): SqlStatement {
    return new Statement(this, sql);
  }
  exec(sql: string) {
    this.handle.exec(sql);
  }
  async batch<T>(statements: SqlStatement[]): Promise<SqlResult<T>[]> {
    this.handle.exec('BEGIN IMMEDIATE');
    try {
      const out = statements.map((s) => (s as Statement).runSync<T>());
      this.handle.exec('COMMIT');
      return out;
    } catch (error) {
      this.handle.exec('ROLLBACK');
      throw error;
    }
  }
  close() {
    this.handle.close();
  }
}
