import type { Env } from '../types';
import { accessConfig } from './team';
// Cloudflare Access can sit in front of the setup page and check people by email.
// A login token signed by the team's Access keys counts as a setup page session.
type Keys = { at: number; keys: Map<string, CryptoKey> };
const cached = new Map<string, Keys>();
const KEYS_MS = 10 * 60 * 1000,
  RETRY_MS = 60 * 1000;
const decode = (part: string) =>
  Uint8Array.from(atob(part.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
const parse = (part: string) => JSON.parse(new TextDecoder().decode(decode(part)));
async function signingKey(team: string, kid: string) {
  let entry = cached.get(team);
  const age = entry ? Date.now() - entry.at : Infinity;
  // An unknown key id refetches at most once a minute, so Access can rotate keys.
  if (!entry || age > KEYS_MS || (!entry.keys.has(kid) && age > RETRY_MS)) {
    const response = await fetch(`https://${team}/cdn-cgi/access/certs`);
    if (!response.ok) return entry?.keys.get(kid);
    const body = (await response.json()) as { keys?: (JsonWebKey & { kid?: string })[] };
    const keys = new Map<string, CryptoKey>();
    for (const jwk of body.keys ?? [])
      if (jwk.kid && jwk.kty === 'RSA')
        keys.set(
          jwk.kid,
          await crypto.subtle.importKey(
            'jwk',
            jwk,
            { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
            false,
            ['verify'],
          ),
        );
    entry = { at: Date.now(), keys };
    cached.set(team, entry);
  }
  return entry.keys.get(kid);
}
// Returns the signed-in email, or null when Access is off or the token is missing or wrong.
export async function accessUser(env: Env, request: Request): Promise<string | null> {
  const token = request.headers.get('cf-access-jwt-assertion') ?? '';
  const parts = token.split('.');
  if (parts.length !== 3 || token.length > 8192) return null;
  const config = await accessConfig(env);
  if (!config) return null;
  try {
    const header = parse(parts[0]!),
      claims = parse(parts[1]!);
    if (header.alg !== 'RS256' || typeof header.kid !== 'string') return null;
    const key = await signingKey(config.teamDomain, header.kid);
    if (!key) return null;
    const signed = new TextEncoder().encode(parts[0] + '.' + parts[1]);
    if (!(await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, decode(parts[2]!), signed)))
      return null;
    const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    const now = Date.now() / 1000;
    if (
      !aud.includes(config.aud) ||
      claims.iss !== `https://${config.teamDomain}` ||
      typeof claims.exp !== 'number' ||
      claims.exp <= now ||
      (typeof claims.nbf === 'number' && claims.nbf > now + 60)
    )
      return null;
    return typeof claims.email === 'string' ? claims.email : 'access';
  } catch {
    return null;
  }
}
