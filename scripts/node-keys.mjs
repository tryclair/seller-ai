// Makes the three install keys for a Node or Docker install, once. Writes <data>/secrets.env with
// mode 0600 and never prints a value. Keys that exist are never replaced: TOKEN_ENC_KEY protects
// the Amazon tokens already saved in the database.
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { join, resolve } from 'node:path';

const dir = resolve(process.argv[2] ?? process.env.DATA_DIR ?? 'data');
const file = join(dir, 'secrets.env');
mkdirSync(dir, { recursive: true, mode: 0o700 });
const current = existsSync(file) ? readFileSync(file, 'utf8') : '';
const has = (name) => new RegExp(`^\\s*${name}\\s*=\\s*\\S`, 'm').test(current);
const make = {
  TOKEN_ENC_KEY: () => randomBytes(32).toString('base64'),
  ADMIN_API_KEY: () => randomBytes(32).toString('hex'),
  MCP_ACCESS_KEY: () => randomBytes(32).toString('hex'),
};
const added = Object.keys(make).filter((name) => !has(name) && !process.env[name]);
if (added.length) {
  const lines = added.map((name) => `${name}=${make[name]()}`).join('\n');
  writeFileSync(
    file,
    (current && !current.endsWith('\n') ? current + '\n' : current) + lines + '\n',
    {
      mode: 0o600,
    },
  );
}
if (existsSync(file)) chmodSync(file, 0o600);
console.log(
  added.length ? `Made keys: ${added.join(', ')} in ${file}` : `Keys are already set in ${file}`,
);
