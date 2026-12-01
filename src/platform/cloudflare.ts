import type { Env } from '../types';
import type { KeyValue } from './types';

// The Cloudflare bindings as wrangler.jsonc declares them. The "Deploy to Cloudflare" button names
// every KV namespace after the project and cannot give two of them different names, so the repo
// declares only OAUTH_KV. Amazon access tokens then share it: their keys start with "access:",
// which the OAuth library ("client:", "grant:", "token:") and consent ("consent:") never use.
// Installs made by scripts/deploy.ts still bind a separate TOKENS namespace, and keep using it.
export type CloudflareEnv = Omit<Env, 'TOKENS'> & { TOKENS?: KeyValue };
export const withCloudflareDefaults = (env: CloudflareEnv): Env =>
  env.TOKENS ? (env as Env) : { ...env, TOKENS: env.OAUTH_KV };
