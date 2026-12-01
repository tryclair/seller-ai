import { readFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import { lock } from 'proper-lockfile';
import { privateWrite, SetupError } from './deploy';

export interface Install {
  version: 1;
  id: string;
  clairApiUrl: string;
  license?: string;
  cloudflareAccountId?: string;
  deployedUrl?: string;
  sourceHash?: string;
}
export const CLAIR_API_URL = 'https://api.tryclair.com';
export const LICENSE_PATTERN = /^si_[A-Za-z0-9_-]{43}$/;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
export function checkOrigin(value: string) {
  const url = new URL(value);
  if (
    (url.protocol !== 'https:' &&
      !(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))) ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  )
    throw new SetupError('Clair must use an HTTPS origin.');
  return url.origin;
}
export async function installState(dir: string, clairApiUrl?: string): Promise<Install> {
  try {
    const value = JSON.parse(await readFile(join(dir, 'install.json'), 'utf8')) as Install &
      Record<string, unknown>;
    if (value.version !== 1 || !UUID.test(value.id)) throw new Error();
    let changed = false;
    // Earlier installs carried keys for a Clair link and a Postgres database that no longer exist.
    for (const key of ['clairUrl', 'secret', 'runtimeSecret', 'claim', 'databaseUrl', 'supabase'])
      if (key in value) {
        delete value[key];
        changed = true;
      }
    if (!value.clairApiUrl || value.clairApiUrl === 'https://app.tryclair.com') {
      value.clairApiUrl = CLAIR_API_URL;
      changed = true;
    } else if (checkOrigin(value.clairApiUrl) !== value.clairApiUrl) throw new Error();
    if (clairApiUrl && checkOrigin(clairApiUrl) !== value.clairApiUrl) {
      if (value.deployedUrl)
        throw new SetupError(
          'This install is deployed against another Clair server. Use its saved URL or a new install name.',
        );
      value.clairApiUrl = checkOrigin(clairApiUrl);
      changed = true;
    }
    if (value.license && !LICENSE_PATTERN.test(value.license)) throw new Error();
    if (changed) await privateWrite(join(dir, 'install.json'), value);
    return value;
  } catch (error) {
    if (error instanceof SetupError) throw error;
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
      throw new SetupError('Cannot read this install. Restore its saved state.');
  }
  const value: Install = {
    version: 1,
    id: randomUUID(),
    clairApiUrl: checkOrigin(clairApiUrl ?? CLAIR_API_URL),
  };
  await privateWrite(join(dir, 'install.json'), value);
  return value;
}
export const saveInstall = (dir: string, value: Install) =>
  privateWrite(join(dir, 'install.json'), value);
export async function withInstallLock<T>(dir: string, task: () => Promise<T>) {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  let release: () => Promise<void>;
  try {
    release = await lock(dir, { realpath: false, stale: 10000, update: 2000, retries: 0 });
  } catch {
    throw new SetupError('Another setup is running for this install. Wait and retry.');
  }
  try {
    return await task();
  } finally {
    await release();
  }
}
async function askLine(question: string) {
  const prompt = createInterface({ input: process.stdin, output: process.stderr });
  try {
    return await prompt.question(question);
  } finally {
    prompt.close();
  }
}
export async function licenseKey(
  state: Install,
  dir: string,
  given: string | undefined,
  options: {
    interactive: boolean;
    progress: (message: string) => void;
    ask?: (question: string) => Promise<string>;
  },
): Promise<string> {
  if (given) {
    if (!LICENSE_PATTERN.test(given.trim()))
      throw new SetupError(
        'The license key looks wrong. It starts with si_ and has 46 characters.',
      );
    state.license = given.trim();
    await saveInstall(dir, state);
    return state.license;
  }
  if (state.license) return state.license;
  if (!options.interactive)
    throw new SetupError(
      'Set SELLERINFRA_LICENSE, or run setup in a local terminal to enter the license key.',
    );
  for (let attempt = 0; attempt < 3; attempt++) {
    const key = (await (options.ask ?? askLine)('Sellerinfra license key: ')).trim();
    if (LICENSE_PATTERN.test(key)) {
      state.license = key;
      await saveInstall(dir, state);
      return key;
    }
    options.progress('The license key looks wrong. It starts with si_ and has 46 characters.');
  }
  throw new SetupError('No valid license key was entered. Run setup again.');
}
export async function openBrowser(url: string) {
  const args =
    process.platform === 'darwin'
      ? ['open', url]
      : process.platform === 'win32'
        ? ['rundll32', 'url.dll,FileProtocolHandler', url]
        : ['xdg-open', url];
  await new Promise<void>((accept, reject) => {
    const child = spawn(args[0]!, args.slice(1), { stdio: 'ignore' });
    const failed = () =>
      reject(
        new SetupError(
          'Could not open a browser. Run setup from a local desktop terminal. Your connections are saved.',
        ),
      );
    child.on('error', failed);
    child.on('close', (code) => (code === 0 ? accept() : failed()));
  });
}
