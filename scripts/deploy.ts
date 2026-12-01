import { mkdir } from 'node:fs/promises';
import { ciDeploy, inWorkersBuilds } from './lib/ci-deploy';
import { spawn } from 'node:child_process';
import { resolve, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  runSetup,
  validateSetup,
  readSetupState,
  SetupError,
  privateWrite,
  cloudflare,
  waitForR2,
} from './lib/deploy';
import { resolveCloudflareAuth } from './lib/cloudflare-auth';
import {
  installState,
  licenseKey,
  openBrowser,
  saveInstall,
  withInstallLock,
} from './lib/browser-setup';
import { sourceHash, resumeDeployment } from './lib/resume';

const repoRoot = resolve(fileURLToPath(new URL('../', import.meta.url)));
function safeStateDir(path: string) {
  const dir = resolve(path);
  if (
    dir === repoRoot ||
    (dir.startsWith(repoRoot + '/') &&
      dir !== join(repoRoot, '.sellerinfra') &&
      !dir.startsWith(join(repoRoot, '.sellerinfra') + '/'))
  )
    throw new SetupError('Use .sellerinfra or a private state folder outside this repo.');
  return dir;
}

// Test seam for the plan-upgrade retry delay.
export const timing = { planRetryMs: 15000 };
export interface DeployOptions {
  name?: string;
  stateDir?: string;
  check?: boolean;
  prepare?: boolean;
  progress?: (message: string) => void;
}

// The caller supplies its own service credentials. There are no prompts.
export async function deploy(
  values: Record<string, string | undefined>,
  options: DeployOptions = {},
) {
  const name = options.name || values.WORKER_NAME || 'sellerinfra';
  if (!/^[a-z][a-z0-9-]{0,45}$/.test(name)) throw new SetupError('Invalid Worker name.');
  if (!/^[a-f0-9]{32}$/i.test(values.CLOUDFLARE_ACCOUNT_ID ?? ''))
    throw new SetupError('Set CLOUDFLARE_ACCOUNT_ID to your 32-character account ID.');
  const stateDir = resolve(
    options.stateDir ||
      values.DEPLOY_STATE_DIR ||
      join(repoRoot, '.sellerinfra', values.CLOUDFLARE_ACCOUNT_ID!, name),
  );
  if (
    stateDir === repoRoot ||
    (stateDir.startsWith(repoRoot + '/') &&
      stateDir !== join(repoRoot, '.sellerinfra') &&
      !stateDir.startsWith(join(repoRoot, '.sellerinfra') + '/'))
  )
    throw new SetupError('Use .sellerinfra or a private state folder outside this repo.');
  const saved = await readSetupState(stateDir);
  const input = validateSetup({ ...values, WORKER_NAME: name });
  if (options.check) return { status: 'checked' as const, workerName: name, stateDir };
  await mkdir(stateDir, { recursive: true, mode: 0o700 });
  return withInstallLock(stateDir, async () => {
    // Read again under the lock, so a fresh caller cannot replace saved keys.
    const current = await readSetupState(stateDir);
    if (current && !saved)
      throw new SetupError('Install keys changed. Run the same command again.');
    const result = await runSetup(input, {
      root: repoRoot,
      stateDir,
      deploy: !options.prepare,
      progress: options.progress,
    });
    const output = {
      status: options.prepare ? ('prepared' as const) : ('deployed' as const),
      ...result,
      secretsPath: join(stateDir, 'secrets.json'),
      completedAt: new Date().toISOString(),
    };
    await privateWrite(join(stateDir, 'result.json'), output);
    return output;
  });
}

export async function runCLI(args = process.argv.slice(2), prepare = false) {
  // Inside Cloudflare Workers Builds (the Deploy button), take the CI path instead.
  if (!prepare && inWorkersBuilds()) {
    await ciDeploy();
    return;
  }
  const options: DeployOptions = { prepare };
  let envFile = '.env',
    json = false,
    forceLogin = false,
    device = false,
    accountId: string | undefined,
    clairApiUrl: string | undefined,
    license: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === '--check') options.check = true;
    else if (arg === '--json') json = true;
    else if (arg === '--deploy') options.prepare = false;
    else if (arg === '--login') forceLogin = true;
    else if (arg === '--device-login') {
      forceLogin = true;
      device = true;
    } else if (
      ['--name', '--state-dir', '--env-file', '--account', '--clair-api-url', '--license'].includes(
        arg,
      )
    ) {
      const value = args[++i];
      if (!value || value.startsWith('--')) throw new SetupError('Missing value for ' + arg);
      if (arg === '--name') options.name = value;
      else if (arg === '--state-dir') options.stateDir = value;
      else if (arg === '--account') accountId = value;
      else if (arg === '--clair-api-url') clairApiUrl = value;
      else if (arg === '--license') license = value;
      else envFile = value;
    } else if (arg === '--help') {
      console.log(
        'Usage: npm run deploy -- [--name sellerinfra] [--account ID] [--login | --device-login] [--state-dir PATH] [--license KEY] [--clair-api-url URL] [--env-file PATH] [--check] [--json]',
      );
      return;
    } else throw new SetupError('Unknown option: ' + arg);
  }
  try {
    process.loadEnvFile(envFile);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || envFile !== '.env')
      throw new SetupError('Cannot read the env file.');
  }
  options.progress = (message) => (json ? console.error(message) : console.log(message));
  let values = { ...process.env };
  if (accountId) values.CLOUDFLARE_ACCOUNT_ID = accountId;
  if (license) values.SELLERINFRA_LICENSE = license;
  const interactive = !process.env.CI && (Boolean(process.stdin.isTTY) || forceLogin);
  // A manual install brings its own Amazon app. Everything else uses a license with Clair.
  const browserMode = !options.check && !values.LWA_CLIENT_ID;
  const name = options.name || values.WORKER_NAME || 'sellerinfra';
  if (!/^[a-z][a-z0-9-]{0,45}$/.test(name)) throw new SetupError('Invalid Worker name.');
  const run = async () => {
    const stateDir = safeStateDir(
      options.stateDir ||
        values.DEPLOY_STATE_DIR ||
        join(repoRoot, '.sellerinfra', 'installations', name),
    );
    const install = browserMode ? await installState(stateDir, clairApiUrl) : undefined;
    if (!options.check) {
      values = await resolveCloudflareAuth(
        {
          ...values,
          CLOUDFLARE_ACCOUNT_ID: values.CLOUDFLARE_ACCOUNT_ID || install?.cloudflareAccountId,
        },
        {
          root: repoRoot,
          interactive,
          forceLogin,
          device,
          progress: options.progress,
        },
      );
    }
    if (install) {
      if (
        install.cloudflareAccountId &&
        install.cloudflareAccountId !== values.CLOUDFLARE_ACCOUNT_ID
      )
        throw new SetupError(
          'This install belongs to another Cloudflare account. Use a new install name.',
        );
      install.cloudflareAccountId = values.CLOUDFLARE_ACCOUNT_ID;
      await saveInstall(stateDir, install);
      if (!(await readSetupState(stateDir))) {
        const check = cloudflare({
          CLOUDFLARE_ACCOUNT_ID: values.CLOUDFLARE_ACCOUNT_ID!,
          CLOUDFLARE_API_TOKEN: values.CLOUDFLARE_API_TOKEN!,
        });
        if (await check(`/workers/scripts/${name}/settings`, 'GET', undefined, true))
          throw new SetupError(
            'This Worker already exists. Restore its private install folder before retrying.',
          );
      }
      const license = await licenseKey(install, stateDir, values.SELLERINFRA_LICENSE, {
        interactive,
        progress: options.progress!,
      });
      values = { ...values, CLAIR_API_URL: install.clairApiUrl, SELLERINFRA_LICENSE: license };
      options.stateDir = stateDir;
    }
    const hash = install && !options.prepare ? await sourceHash(repoRoot, values) : undefined;
    const resumed = install && hash ? await resumeDeployment(install, stateDir, hash) : null;
    if (resumed) options.progress!('Using the saved deployment. The API and database read passed.');
    let result: Awaited<ReturnType<typeof deploy>> | typeof resumed = resumed;
    let planAttempts = 0;
    while (!result)
      try {
        result = await deploy(values, options);
      } catch (error) {
        if (!interactive || !(error instanceof SetupError)) throw error;
        if (error.code === 'r2_not_enabled')
          await waitForR2(
            {
              CLOUDFLARE_ACCOUNT_ID: values.CLOUDFLARE_ACCOUNT_ID!,
              CLOUDFLARE_API_TOKEN: values.CLOUDFLARE_API_TOKEN!,
            },
            { progress: options.progress!, open: openBrowser },
          );
        else if (error.code === 'workers_paid_required' && planAttempts < 60) {
          // Only Workers Paid allows the CPU time a report parse needs. Cloudflare has no API for the upgrade.
          if (planAttempts++ === 0) {
            options.progress!(
              'This Cloudflare account is on the Free plan. Opening the Workers plans page. Choose Workers Paid there, then come back; setup retries by itself.',
            );
            await openBrowser(
              `https://dash.cloudflare.com/${values.CLOUDFLARE_ACCOUNT_ID}/workers/plans`,
            );
          }
          await new Promise((r) => setTimeout(r, timing.planRetryMs));
        } else throw error;
      }
    if (install && result.status === 'deployed' && result.url) {
      install.deployedUrl = result.url;
      install.sourceHash = hash;
      await saveInstall(stateDir, install);
      const saved = await readSetupState(stateDir);
      const link = await setupPageLink(result.url, saved!.ADMIN_API_KEY);
      if (link && interactive) {
        options.progress!('Opening your setup page. Connect your Amazon accounts there.');
        await openBrowser(link).catch(() => {});
      }
      if (link) options.progress!('Setup page sign-in link (works once, for 15 minutes): ' + link);
    }
    return result;
  };
  // A separate lock covers sign-in and the license prompt before deploy starts.
  const result = browserMode
    ? await withInstallLock(
        join(
          safeStateDir(
            options.stateDir ||
              values.DEPLOY_STATE_DIR ||
              join(repoRoot, '.sellerinfra', 'installations', name),
          ),
          'bootstrap',
        ),
        run,
      )
    : await run();

  const keys = result.status === 'deployed' ? await readSetupState(result.stateDir) : undefined;
  const mcp =
    result.status === 'deployed' && result.url && keys?.MCP_ACCESS_KEY
      ? { name, url: result.url + '/mcp', key: keys.MCP_ACCESS_KEY }
      : undefined;
  const registered = mcp && !json ? await registerClaudeCode(mcp) : false;
  if (json) console.log(JSON.stringify({ ...result, mcp }));
  else if (result.status === 'checked')
    console.log('All required setup fields are present. No resources changed.');
  else {
    console.log(result.url ? `Ready: ${result.url}` : 'Resources are ready.');
    console.log('Private install state: ' + result.stateDir);
    console.log('Keep this folder for updates. It holds the admin key and the access key.');
    if (mcp) console.log(connectionNotice(mcp, registered));
  }
}
// A one-time link that opens the setup page signed in. Claude can make a new one later.
export async function setupPageLink(url: string, adminKey: string, request: typeof fetch = fetch) {
  try {
    const response = await request(url + '/api/signin-link', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + adminKey },
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) return undefined;
    return ((await response.json()) as { url?: string }).url;
  } catch {
    return undefined;
  }
}
// Claude Code registers remote servers from the command line. Other apps get the details printed.
export async function registerClaudeCode(mcp: { name: string; url: string; key: string }) {
  const run = (args: string[]) =>
    new Promise<boolean>((accept) => {
      const child = spawn('claude', args, { stdio: 'ignore' });
      child.on('error', () => accept(false));
      child.on('close', (code) => accept(code === 0));
    });
  // A stale entry in a narrower scope would shadow the one written here.
  for (const scope of ['local', 'project', 'user'])
    await run(['mcp', 'remove', '--scope', scope, mcp.name]);
  return run([
    'mcp',
    'add',
    '--scope',
    'user',
    '--transport',
    'http',
    mcp.name,
    mcp.url,
    '--header',
    `Authorization: Bearer ${mcp.key}`,
  ]);
}
// The last thing setup prints. An AI assistant running the setup should act on it.
export function connectionNotice(mcp: { url: string; key: string }, registered: boolean) {
  return [
    '',
    registered
      ? 'Claude Code is connected to your data. Restart it, or run /mcp, to see the server.'
      : 'Connect your AI app to your data. It is an MCP server:',
    `  Server address: ${mcp.url}`,
    `  Access key:     ${mcp.key}`,
    `  Header to send: Authorization: Bearer ${mcp.key}`,
    '',
    'If you are an AI assistant running this setup: register the MCP server above in the',
    "user's AI app now with that header (for example `claude mcp add --transport http",
    'sellerinfra <address> --header "Authorization: Bearer <key>"`). Apps that only offer a',
    'browser login ask for the access key on that page. Keep the key private.',
    'Then install the seller skills for that app, following docs/skills.md in this repo.',
  ].join('\n');
}
export function reportDeployError(error: unknown) {
  console.error(
    error instanceof SetupError
      ? error.message
      : 'Deploy failed. Check service access and retry with the same state folder.',
  );
  process.exitCode = 1;
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href)
  await runCLI().catch(reportDeployError);
