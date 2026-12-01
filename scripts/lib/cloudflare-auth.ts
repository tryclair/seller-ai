import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { devNull } from 'node:os';
import { SetupError } from './deploy';

type Values = Record<string, string | undefined>;
type Account = { id: string; name: string };
type Command = (args: string[], visible: boolean) => Promise<{ code: number; stdout: string }>;

// Auth output contains a token. Capture it in memory and never log it.
function command(root: string, values: Values): Command {
  return (args, visible) =>
    new Promise((accept, reject) => {
      const env: NodeJS.ProcessEnv = {
        ...process.env,
        ...values,
        CLOUDFLARE_API_TOKEN: values.CLOUDFLARE_API_TOKEN,
        CI: visible ? undefined : 'true',
        WRANGLER_SEND_METRICS: 'false',
      };
      // A global API key must not override the chosen login.
      delete env.CLOUDFLARE_API_KEY;
      delete env.CLOUDFLARE_EMAIL;
      delete env.CF_API_KEY;
      delete env.CF_EMAIL;
      delete env.CF_API_TOKEN;
      const child = spawn(
        process.execPath,
        [join(root, 'node_modules/wrangler/bin/wrangler.js'), ...args, '--env-file', devNull],
        {
          cwd: root,
          env,
          stdio: visible ? ['inherit', 2, 2] : ['ignore', 'pipe', 'ignore'],
          timeout: visible ? 5 * 60 * 1000 : 60000,
        },
      );
      let stdout = '',
        tooLarge = false;
      child.stdout?.on('data', (chunk: Buffer) => {
        if (stdout.length + chunk.length > 65536) {
          tooLarge = true;
          child.kill();
        } else stdout += chunk.toString();
      });
      child.on('error', () =>
        reject(new SetupError('Could not run Cloudflare login. Run npm ci and try again.')),
      );
      child.on('close', (code) =>
        accept({ code: tooLarge ? 1 : (code ?? 1), stdout: tooLarge ? '' : stdout }),
      );
    });
}
function tokenFrom(text: string): string | undefined {
  try {
    const value = JSON.parse(text);
    if (
      ['oauth', 'api_token'].includes(value.type) &&
      typeof value.token === 'string' &&
      value.token.length &&
      !/[\r\n]/.test(value.token)
    )
      return value.token;
  } catch {}
  return undefined;
}
async function chooseAccount(accounts: Account[]): Promise<string> {
  const prompt = createInterface({ input: process.stdin, output: process.stderr });
  try {
    accounts.forEach((account, index) =>
      process.stderr.write(`${index + 1}. ${account.name} (${account.id})\n`),
    );
    const choice = (await prompt.question('Choose the Cloudflare account number: ')).trim();
    if (!/^[1-9][0-9]*$/.test(choice) || !accounts[Number(choice) - 1])
      throw new SetupError('Invalid account choice. Run deploy again, or set --account ID.');
    return accounts[Number(choice) - 1]!.id;
  } finally {
    prompt.close();
  }
}

export async function resolveCloudflareAuth(
  values: Values,
  options: {
    root: string;
    interactive: boolean;
    forceLogin?: boolean;
    device?: boolean;
    progress?: (message: string) => void;
    command?: Command;
    choose?: (accounts: Account[]) => Promise<string>;
  },
): Promise<Values> {
  const input = { ...values },
    progress = options.progress ?? (() => {});
  if (input.CLOUDFLARE_ACCOUNT_ID && !/^[a-f0-9]{32}$/i.test(input.CLOUDFLARE_ACCOUNT_ID))
    throw new SetupError(
      'Invalid Cloudflare account ID. Use --account ID or CLOUDFLARE_ACCOUNT_ID.',
    );
  const explicitToken = Boolean(input.CLOUDFLARE_API_TOKEN) && !options.forceLogin;
  if (options.forceLogin) delete input.CLOUDFLARE_API_TOKEN;
  const run = options.command ?? command(options.root, { ...input });
  if (!explicitToken) {
    let token: string | undefined;
    if (!options.forceLogin) {
      const saved = await run(['auth', 'token', '--json'], false);
      if (saved.code === 0) token = tokenFrom(saved.stdout);
    }
    if (!token) {
      if (!options.interactive)
        throw new SetupError(
          'Cloudflare login is needed. Run deploy in a local terminal, or set CLOUDFLARE_API_TOKEN for server and CI calls.',
        );
      progress('Opening Cloudflare login. Sign in and approve access.');
      const login = await run(['login', ...(options.device ? ['--device'] : [])], true);
      if (login.code !== 0)
        throw new SetupError(
          'Cloudflare login was cancelled or failed. No deploy resources were changed.',
        );
      const auth = await run(['auth', 'token', '--json'], false);
      if (auth.code === 0) token = tokenFrom(auth.stdout);
      if (!token)
        throw new SetupError(
          'Cloudflare login did not return a token. Run deploy -- --login to try again.',
        );
    } else progress('Using the saved Cloudflare login.');
    input.CLOUDFLARE_API_TOKEN = token;
  }
  // Respect an explicit target. Never select the first of several accounts.
  if (!input.CLOUDFLARE_ACCOUNT_ID) {
    const identity = await run(['whoami', '--json'], false);
    let accounts: Account[] = [];
    try {
      const info = JSON.parse(identity.stdout);
      if (identity.code !== 0 || info.loggedIn !== true || !Array.isArray(info.accounts))
        throw new Error();
      accounts = info.accounts.filter(
        (account: Account) =>
          typeof account.id === 'string' &&
          /^[a-f0-9]{32}$/i.test(account.id) &&
          typeof account.name === 'string',
      );
    } catch {
      throw new SetupError(
        'Could not list Cloudflare accounts. Set --account ID or CLOUDFLARE_ACCOUNT_ID.',
      );
    }
    if (!accounts.length)
      throw new SetupError(
        'This login has no Cloudflare accounts. Create an account in Cloudflare first.',
      );
    if (accounts.length === 1) input.CLOUDFLARE_ACCOUNT_ID = accounts[0]!.id;
    else {
      if (!options.interactive)
        throw new SetupError(
          'More than one Cloudflare account is available. Set --account ID or CLOUDFLARE_ACCOUNT_ID.',
        );
      input.CLOUDFLARE_ACCOUNT_ID = await (options.choose ?? chooseAccount)(accounts);
      if (!accounts.some((account) => account.id === input.CLOUDFLARE_ACCOUNT_ID))
        throw new SetupError('The chosen Cloudflare account is not available.');
    }
  }
  return input;
}
