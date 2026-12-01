// Tables only the Node host uses. Applied at start, never part of migrations/, so Cloudflare
// installs never get them. The query guard keeps every platform_ table out of user SQL.
export const NODE_SCHEMA = `
CREATE TABLE IF NOT EXISTS platform_runs (
 id TEXT PRIMARY KEY,
 params TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('queued','running','sleeping','complete','errored')),
 wake_at TEXT,
 lease_until TEXT,
 lease_owner TEXT,
 output TEXT,
 error TEXT,
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS platform_runs_due ON platform_runs(status, wake_at);
CREATE TABLE IF NOT EXISTS platform_steps (
 run_id TEXT NOT NULL,
 name TEXT NOT NULL,
 result TEXT,
 wake_at TEXT,
 attempts INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY (run_id, name)
);
CREATE TABLE IF NOT EXISTS platform_kv (
 ns TEXT NOT NULL,
 key TEXT NOT NULL,
 value TEXT NOT NULL,
 expires_at INTEGER,
 PRIMARY KEY (ns, key)
);
`;
