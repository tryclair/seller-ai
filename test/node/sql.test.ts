import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NodeSql } from '../../src/platform/node/sql';
import { migrate } from '../../src/platform/node/migrate';
import { all, one, run, batch, stmt, fence } from '../../src/db/client';
import { executeQuery } from '../../src/query/executor';
import type { Env } from '../../src/types';

const fresh = async (path = ':memory:') => {
  const db = new NodeSql(path);
  await migrate(db, 'migrations');
  return db;
};
describe('Node SQL adapter', () => {
  it('answers in D1 shapes and binds undefined and booleans', async () => {
    const db = await fresh();
    db.exec('CREATE TABLE t(a,b)');
    expect(await run(db, 'INSERT INTO t VALUES(?,?)', [undefined, true])).toBe(1);
    expect(await one(db, 'SELECT a,b FROM t')).toEqual({ a: null, b: 1 });
    expect(await one(db, 'SELECT a FROM t WHERE 0')).toBeUndefined();
    const ret = await all(db, 'UPDATE t SET a=? RETURNING a', ['x']);
    expect(ret).toEqual([{ a: 'x' }]);
    expect(
      await one(db, "SELECT value FROM json_each(?) WHERE value->>'$.k'='v'", ['[{"k":"v"}]']),
    ).toBeTruthy();
  });
  it('commits a batch as one transaction', async () => {
    const db = await fresh();
    db.exec('CREATE TABLE t(a)');
    await batch(db, [stmt(db, 'INSERT INTO t VALUES(1)'), stmt(db, 'INSERT INTO t VALUES(2)')]);
    expect(await all(db, 'SELECT a FROM t ORDER BY a')).toEqual([{ a: 1 }, { a: 2 }]);
  });
  it('rolls a batch back when the fence fails and maps it to stale_claim', async () => {
    const db = await fresh();
    db.exec('CREATE TABLE t(a)');
    await expect(
      batch(db, [
        stmt(db, 'INSERT INTO t VALUES(1)'),
        fence(db, '1=0'),
        stmt(db, 'INSERT INTO t VALUES(2)'),
      ]),
    ).rejects.toMatchObject({ code: 'stale_claim' });
    expect(await all(db, 'SELECT a FROM t')).toEqual([]);
    // The connection is usable after the rollback.
    await batch(db, [stmt(db, 'INSERT INTO t VALUES(3)'), fence(db, '1=1')]);
    expect(await all(db, 'SELECT a FROM t')).toEqual([{ a: 3 }]);
  });
  it('applies migrations once and records them in d1_migrations', async () => {
    const db = await fresh();
    expect(await migrate(db, 'migrations')).toEqual([]);
    const names = await all<{ name: string }>(db, 'SELECT name FROM d1_migrations ORDER BY id');
    expect(names[0]!.name).toBe('0001_control.sql');
    expect(names.some((n) => n.name === '0016_settings.sql')).toBe(true);
  });
  it('rolls back a broken migration and names it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mig-'));
    const { writeFileSync } = await import('node:fs');
    writeFileSync(join(dir, '0001_ok.sql'), 'CREATE TABLE ok(a);');
    writeFileSync(join(dir, '0002_bad.sql'), 'CREATE TABLE half(a); SELECT nope FROM missing;');
    const db = new NodeSql(':memory:');
    await expect(migrate(db, dir)).rejects.toThrow(/0002_bad\.sql/);
    expect(await one(db, "SELECT 1 FROM sqlite_master WHERE name='half'")).toBeUndefined();
    expect(await all(db, 'SELECT name FROM d1_migrations')).toEqual([{ name: '0001_ok.sql' }]);
  });
});
describe('User SQL on Node', () => {
  const env = async () => {
    const path = join(mkdtempSync(join(tmpdir(), 'q-')), 'db.sqlite');
    return { DB: await fresh(path) } as unknown as Env;
  };
  it('reads published views on a read-only connection', async () => {
    const e = await env();
    const out = await executeQuery(e, 'SELECT 1 AS one');
    expect(out.rows).toEqual([{ one: 1 }]);
  });
  it('refuses the Node-only tables', async () => {
    const e = await env();
    for (const t of ['platform_kv', 'platform_steps', 'platform_runs'])
      await expect(executeQuery(e, `SELECT * FROM ${t}`)).rejects.toMatchObject({
        code: 'read_denied',
      });
  });
  it('cannot write even past the guard', async () => {
    const e = await env();
    await expect(
      e.DB.prepare(
        "SELECT * FROM (INSERT INTO control_settings VALUES('license','x','x','x') RETURNING 1)",
      ).raw({ columnNames: true }),
    ).rejects.toThrow();
    await expect(
      (e.DB as NodeSql)
        .prepare('WITH x AS (SELECT 1) INSERT INTO control_fence(k) SELECT 1 FROM x RETURNING k')
        .raw({ columnNames: true }),
    ).rejects.toThrow(/readonly|read-only/i);
  });
});
