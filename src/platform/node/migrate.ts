import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { NodeSql } from './sql';
import { NODE_SCHEMA } from './schema';

// Applies migrations/*.sql in name order, each in its own transaction, recorded in d1_migrations:
// the same table Wrangler uses, so the two hosts agree on what ran.
export async function migrate(db: NodeSql, dir: string, log: (name: string) => void = () => {}) {
  db.exec(
    'CREATE TABLE IF NOT EXISTS d1_migrations(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP)',
  );
  const done = new Set(
    (await db.prepare('SELECT name FROM d1_migrations').all<{ name: string }>()).results.map(
      (r) => r.name,
    ),
  );
  const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
  const applied: string[] = [];
  for (const name of files) {
    if (done.has(name)) continue;
    const sql = await readFile(join(dir, name), 'utf8');
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(sql);
      await db.prepare('INSERT INTO d1_migrations(name) VALUES(?)').bind(name).run();
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw new Error(`Migration ${name} failed: ${(error as Error).message}`);
    }
    applied.push(name);
    log(name);
  }
  db.exec(NODE_SCHEMA);
  return applied;
}
