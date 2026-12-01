// Stands in for 'cloudflare:test' when test/integration/* runs on Node (vitest.node.config.ts).
// Each test file gets its own migrated in-memory SQLite database, as each gets its own D1 on
// Cloudflare.
import { fileURLToPath } from 'node:url';
import { NodeSql } from '../../src/platform/node/sql';
import { migrate } from '../../src/platform/node/migrate';
const db = new NodeSql(':memory:');
await migrate(db, fileURLToPath(new URL('../../migrations', import.meta.url)));
export const env = { DB: db };
