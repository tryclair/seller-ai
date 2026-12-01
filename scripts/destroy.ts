import { readFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { cloudflare, SetupError, type SetupInput } from './lib/deploy';
import { resolveCloudflareAuth } from './lib/cloudflare-auth';

const repoRoot = resolve(fileURLToPath(new URL('../', import.meta.url)));
export interface Resources {
  name: string;
  accountId: string;
  workflow?: string;
  kv: string[];
  d1?: string;
  bucket?: string;
}
// The generated config of an install names every resource setup created for it.
export function resourcesFrom(config: Record<string, any>): Resources {
  return {
    name: config.name,
    accountId: config.account_id,
    workflow: config.workflows?.[0]?.name,
    kv: (config.kv_namespaces ?? []).map((kv: { id: string }) => kv.id),
    d1: config.d1_databases?.[0]?.database_id,
    bucket: config.r2_buckets?.[0]?.bucket_name,
  };
}
export async function destroy(
  input: SetupInput,
  r: Resources,
  options: { progress: (message: string) => void; request?: typeof fetch },
) {
  const cf = cloudflare(input, options.request),
    progress = options.progress;
  progress(`Deleting Worker ${r.name} and its Workflow.`);
  await cf(`/workers/scripts/${r.name}?force=true`, 'DELETE', undefined, true);
  if (r.workflow) await cf(`/workflows/${r.workflow}`, 'DELETE', undefined, true);
  for (const id of r.kv) {
    progress(`Deleting KV store ${id}.`);
    await cf(`/storage/kv/namespaces/${id}`, 'DELETE', undefined, true);
  }
  if (r.d1) {
    progress(`Deleting D1 database ${r.d1}.`);
    await cf(`/d1/database/${r.d1}`, 'DELETE', undefined, true);
  }
  if (r.bucket) {
    await emptyBucket(cf, r.bucket, progress);
    await cf(`/r2/buckets/${r.bucket}`, 'DELETE', undefined, true);
    progress(`Deleted bucket ${r.bucket}.`);
  }
}
// A bucket deletes only when empty. List a page, delete it, repeat. A transient network error
// during the bulk deletes is retried rather than leaving the install half removed.
export async function emptyBucket(
  cf: ReturnType<typeof cloudflare>,
  bucket: string,
  progress: (message: string) => void,
) {
  const retry = async <T>(fn: () => Promise<T>): Promise<T> => {
    for (let attempt = 0; ; attempt++)
      try {
        return await fn();
      } catch (error) {
        if (attempt >= 4) throw error;
        await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
      }
  };
  let deleted = 0;
  for (;;) {
    const page = await retry(() =>
      cf<{ key: string }[]>(`/r2/buckets/${bucket}/objects?per_page=1000`, 'GET', undefined, true),
    );
    if (!page?.length) break;
    for (let i = 0; i < page.length; i += 20)
      await Promise.all(
        page
          .slice(i, i + 20)
          .map((o) =>
            retry(() => cf(`/r2/buckets/${bucket}/objects/${encodeURIComponent(o.key)}`, 'DELETE')),
          ),
      );
    deleted += page.length;
    progress(`Deleted ${deleted} objects from ${bucket}.`);
  }
}
export async function runCLI(args = process.argv.slice(2)) {
  let name = 'sellerinfra',
    stateDir: string | undefined,
    yes = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === '--yes') yes = true;
    else if (arg === '--name' || arg === '--state-dir') {
      const value = args[++i];
      if (!value || value.startsWith('--')) throw new SetupError('Missing value for ' + arg);
      if (arg === '--name') name = value;
      else stateDir = value;
    } else if (arg === '--help') {
      console.log('Usage: npm run destroy -- [--name sellerinfra] [--state-dir PATH] --yes');
      return;
    } else throw new SetupError('Unknown option: ' + arg);
  }
  const dir = resolve(stateDir ?? join(repoRoot, '.sellerinfra', 'installations', name));
  let config: Record<string, any>;
  try {
    config = JSON.parse(await readFile(join(dir, 'wrangler.json'), 'utf8'));
  } catch {
    throw new SetupError(`No deployed install found in ${dir}.`);
  }
  const r = resourcesFrom(config);
  console.log(
    `This deletes Worker ${r.name}, Workflow ${r.workflow}, D1 ${r.d1}, R2 bucket ${r.bucket}, ${r.kv.length} KV stores, and the folder ${dir}. All report data in this install is lost.`,
  );
  if (!yes) {
    console.log('Add --yes to delete.');
    return;
  }
  const values = await resolveCloudflareAuth(
    { ...process.env, CLOUDFLARE_ACCOUNT_ID: r.accountId },
    { root: repoRoot, interactive: false, progress: console.log },
  );
  await destroy(
    {
      CLOUDFLARE_ACCOUNT_ID: values.CLOUDFLARE_ACCOUNT_ID!,
      CLOUDFLARE_API_TOKEN: values.CLOUDFLARE_API_TOKEN!,
    },
    r,
    { progress: console.log },
  );
  await rm(dir, { recursive: true, force: true });
  console.log('Removed. Run bash scripts/deploy.sh for a fresh install.');
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href)
  await runCLI().catch((error) => {
    console.error(error instanceof SetupError ? error.message : 'Destroy failed: ' + String(error));
    process.exitCode = 1;
  });
