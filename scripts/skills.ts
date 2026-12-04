// Seller skills shipped with the repo, one folder per skill under sellerinfra-skills/skills/.
//   npm run skills          copy shared-rules.md into every SKILL.md
//   npm run skills -- --check   fail if any skill's shared block is out of date
//   npm run skills:pack     build dist/sellerinfra-skills.zip to upload as a plugin
import { readFileSync, readdirSync, writeFileSync, mkdirSync, existsSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
const root = resolve(import.meta.dirname, '..', 'sellerinfra-skills');
const START = '<!-- shared:start -->',
  END = '<!-- shared:end -->';
export const skillDirs = () =>
  readdirSync(join(root, 'skills'), { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
export const skillPath = (name: string) => join(root, 'skills', name, 'SKILL.md');
export function withShared(text: string, shared: string) {
  const a = text.indexOf(START),
    b = text.indexOf(END);
  if (a < 0 || b < a) throw new Error('missing shared block markers');
  return text.slice(0, a + START.length) + '\n\n' + shared.trim() + '\n\n' + text.slice(b);
}
// A skill that only carries out changes (ads-ops, sc-ops) has no analysis, so it leaves the block out.
export const hasShared = (text: string) => text.includes(START);
const sharing = () =>
  skillDirs().filter((name) => hasShared(readFileSync(skillPath(name), 'utf8')));
export function outdated(): string[] {
  const shared = readFileSync(join(root, 'shared-rules.md'), 'utf8');
  return sharing().filter((name) => {
    const text = readFileSync(skillPath(name), 'utf8');
    return withShared(text, shared) !== text;
  });
}
function sync() {
  const shared = readFileSync(join(root, 'shared-rules.md'), 'utf8');
  const names = sharing();
  for (const name of names) {
    const text = readFileSync(skillPath(name), 'utf8');
    writeFileSync(skillPath(name), withShared(text, shared));
  }
  console.log(`Shared rules copied into ${names.length} skills.`);
}
function pack() {
  const stale = outdated();
  if (stale.length) throw new Error('Run npm run skills first: ' + stale.join(', '));
  const dist = resolve(root, '..', 'dist');
  mkdirSync(dist, { recursive: true });
  const zip = join(dist, 'sellerinfra-skills.zip');
  if (existsSync(zip)) rmSync(zip);
  // The zip holds the plugin folder's contents: .claude-plugin/plugin.json and skills/.
  execFileSync('zip', ['-qr', zip, '.claude-plugin', 'skills'], { cwd: root });
  console.log('Built ' + zip);
}
if (import.meta.url === `file://${process.argv[1]}`) {
  const arg = process.argv[2];
  if (arg === 'pack') pack();
  else if (arg === '--check') {
    const stale = outdated();
    if (stale.length) {
      console.error('Out of date, run npm run skills: ' + stale.join(', '));
      process.exit(1);
    }
    console.log('All skills are in sync.');
  } else sync();
}
