import { z } from 'zod';
import type { Env } from '../types';
import { all, one, run, now, list } from '../db/client';
import { encrypt, decrypt } from '../auth/crypto';
import { AppError } from '../errors';
import { REPORT_JOBS } from '../registry';
import { INTEGRATIONS, integration } from './catalog';
import type { IntegrationDef, Secret } from './types';
export { INTEGRATIONS } from './catalog';
const MAX_RESPONSE = 1024 * 1024;
function definition(id: string): IntegrationDef {
  const def = integration(id);
  if (!def) throw new AppError('not_found', 'That integration does not exist.', 404);
  return def;
}
const notConnected = (def: IntegrationDef) =>
  new AppError(
    'not_connected',
    `${def.name} is not connected. Ask the user to connect it on the setup page under Integrations.`,
    409,
  );
// A key saved on the setup page, else Keepa's install-time key.
async function secretFor(env: Env, id: string): Promise<Secret | undefined> {
  const row = await one<{ secret_enc: string }>(
    env.DB,
    'SELECT secret_enc FROM control_integrations WHERE provider=?',
    [id],
  );
  if (row) return JSON.parse(await decrypt(row.secret_enc, env.TOKEN_ENC_KEY));
  if (id === 'keepa' && env.KEEPA_API_KEY) return { key: env.KEEPA_API_KEY };
  return undefined;
}
// Studio reads the image keys directly; Claude never does.
export const integrationSecret = secretFor;
export const keepaKey = async (env: Env) => (await secretFor(env, 'keepa'))?.key;
// Resolves saved keys into the environment so existing checks see them.
export async function withIntegrations(env: Env): Promise<Env> {
  const key = await keepaKey(env);
  return key === env.KEEPA_API_KEY ? env : { ...env, KEEPA_API_KEY: key };
}
async function savedRows(env: Env) {
  return all<{ provider: string; hint: string; updated_at: string }>(
    env.DB,
    'SELECT provider,hint,updated_at FROM control_integrations',
  );
}
// What the setup page shows. No secrets, only the last 4 characters of the key.
export async function listIntegrations(env: Env) {
  const rows = await savedRows(env);
  return INTEGRATIONS.map((def) => {
    const row = rows.find((r) => r.provider === def.id);
    const fromInstall = def.id === 'keepa' && !row && !!env.KEEPA_API_KEY;
    return {
      id: def.id,
      name: def.name,
      logo: def.logo ?? null,
      color: def.color ?? '#4b5160',
      blurb: def.blurb,
      open: def.open,
      steps: def.steps,
      fields: def.fields.map(({ name, label, secret, default: value }) => ({
        name,
        label,
        secret,
        default: value ?? '',
      })),
      done: def.done,
      syncs: def.syncs,
      connected: !!row || fromInstall,
      fromInstall,
      hint: row?.hint ?? null,
      updatedAt: row?.updated_at ?? null,
    };
  });
}
export async function saveIntegration(env: Env, id: string, body: unknown) {
  const def = definition(id);
  const shape = Object.fromEntries(
    def.fields.map((f) => [
      f.name,
      f.default !== undefined
        ? z
            .string()
            .trim()
            .max(500)
            .optional()
            .transform((v) => v || f.default!)
        : z
            .string()
            .trim()
            .min(f.secret ? 8 : 1)
            .max(500),
    ]),
  );
  const secret = z.object(shape).parse(body) as Secret;
  await def.check?.(secret);
  const shown = def.fields.find((f) => f.secret) ?? def.fields[0]!;
  await run(
    env.DB,
    `INSERT INTO control_integrations(provider,secret_enc,hint,updated_at) VALUES(?,?,?,?)
    ON CONFLICT(provider) DO UPDATE SET secret_enc=excluded.secret_enc,hint=excluded.hint,updated_at=excluded.updated_at`,
    [
      id,
      await encrypt(JSON.stringify(secret), env.TOKEN_ENC_KEY),
      '…' + secret[shown.name]!.slice(-4),
      now(),
    ],
  );
  return { saved: true };
}
export async function removeIntegration(env: Env, id: string) {
  definition(id);
  await run(env.DB, 'DELETE FROM control_integrations WHERE provider=?', [id]);
  // Its nightly reports stop until a key is back, so the setup page says so.
  if (!(await secretFor(env, id)))
    await run(
      env.DB,
      'UPDATE control_pipeline_state SET enabled=0 WHERE job IN (SELECT value FROM json_each(?))',
      [list(REPORT_JOBS.filter((j) => j.provider === id).map((j) => j.name))],
    );
  return { removed: true };
}
// For Claude: what is connected and which live calls each allows.
export async function integrationsForClaude(env: Env) {
  const rows = await savedRows(env);
  return INTEGRATIONS.map((def) => ({
    id: def.id,
    name: def.name,
    connected:
      rows.some((r) => r.provider === def.id) || (def.id === 'keepa' && !!env.KEEPA_API_KEY),
    nightlyReport: def.syncs,
    docs: def.api.docs,
    notes: def.api.notes,
    endpoints: def.api.allow.map((e) => ({
      method: e.method,
      path: e.path.source.replace(/^\^|\$$/g, '').replaceAll('\\/', '/'),
      note: e.note,
    })),
  }));
}
export const CallInput = z.object({
  integration: z.string().max(40),
  method: z.enum(['GET', 'POST']).default('GET'),
  path: z.string().startsWith('/').max(300),
  query: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
  body: z.unknown().optional(),
});
// One live call to a connected service. The engine adds the key; Claude never sees it.
export async function callIntegration(env: Env, input: z.infer<typeof CallInput>) {
  const def = definition(input.integration);
  if (input.path.includes('..') || input.path.includes('//'))
    throw new AppError('path_not_allowed', 'That path is not allowed.', 400);
  const endpoint = def.api.allow.find((e) => e.method === input.method && e.path.test(input.path));
  if (!endpoint)
    throw new AppError(
      'path_not_allowed',
      `${def.name} allows only the endpoints listed by list_integrations.`,
      400,
    );
  const secret = await secretFor(env, def.id);
  if (!secret) throw notConnected(def);
  const auth = def.api.auth(secret);
  const url = new URL(def.api.base + input.path);
  for (const [k, v] of Object.entries(input.query ?? {})) url.searchParams.set(k, String(v));
  for (const [k, v] of Object.entries(auth.query ?? {})) url.searchParams.set(k, v);
  let response: Response;
  try {
    response = await fetch(url, {
      method: input.method,
      headers: { accept: 'application/json', ...auth.headers },
      body: input.method === 'POST' ? JSON.stringify(input.body ?? {}) : undefined,
      redirect: 'manual',
      signal: AbortSignal.timeout(30000),
    });
  } catch {
    throw new AppError('call_failed', `${def.name} did not answer. Try again shortly.`, 502, true);
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  let text = new TextDecoder().decode(bytes.subarray(0, MAX_RESPONSE));
  // Some services echo request details; the key must never reach Claude.
  for (const value of Object.values(secret))
    if (value.length >= 8) text = text.replaceAll(value, '[key]');
  let body: unknown = text;
  try {
    body = JSON.parse(text);
  } catch {}
  return { status: response.status, truncated: bytes.length > MAX_RESPONSE, body };
}
