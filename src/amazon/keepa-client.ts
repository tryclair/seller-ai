import type { Account, Env, Part, Run } from '../types';
import { marketplace } from './marketplaces';
import { assertClaim } from '../db/control';
import { apiPermit } from '../control/limits';
import { AppError } from '../errors';
import { keepaKey } from '../integrations';
import { run as exec } from '../db/client';
// Tokens one product costs with stats, buybox and rating: 1 + 2 + up to 1.
const TOKENS_PER_PRODUCT = 4;
// How long to wait, in seconds, when Keepa answers 429 because the plan's tokens are used up. Keepa's
// body says how many tokens are left (negative when overdrawn), the refill per minute, and the
// milliseconds to the next refill. Wait until this request's tokens are back, at least 30 seconds.
export function keepaTokenWait(body: unknown, asins: number): number {
  const b = (body ?? {}) as { tokensLeft?: unknown; refillRate?: unknown; refillIn?: unknown };
  const left = Number(b.tokensLeft),
    rate = Number(b.refillRate),
    refillIn = Number(b.refillIn);
  if (!Number.isFinite(left) || !Number.isFinite(rate) || rate <= 0) return 300;
  const short = Math.max(0, asins * TOKENS_PER_PRODUCT - left);
  const seconds = Math.max(
    Number.isFinite(refillIn) ? refillIn / 1000 : 0,
    Math.ceil(short / rate) * 60,
  );
  return Math.min(3600, Math.max(30, Math.ceil(seconds) + 5));
}
export async function keepaProducts(env: Env, a: Account, r: Run, part: Part) {
  const key = await keepaKey(env);
  if (!key) throw new AppError('disabled', 'Keepa is not configured.', 409);
  const domain = marketplace(a.country_code).keepaDomain;
  if (!domain)
    throw new AppError('unsupported_marketplace', 'Keepa does not support this marketplace.', 409);
  await assertClaim(env.DB, r);
  const wait = await apiPermit(env.DB, 'keepa', 'products', 10000);
  if (wait) throw new AppError('rate_wait', 'Keepa budget is busy.', 429, true, wait);
  const params = new URLSearchParams({
    key,
    domain: String(domain),
    asin: part.asins!.join(','),
    history: '0',
    stats: '180',
    // Adds the current Buy Box seller to stats (2 more tokens per product); the Products page
    // shows who holds it.
    buybox: '1',
    // Adds the current star rating and review count to stats (up to 1 more token per product).
    rating: '1',
  });
  const response = await fetch('https://api.keepa.com/product?' + params, {
    signal: AbortSignal.timeout(60000),
  });
  if (response.status === 429) {
    const body = await response.json().catch(() => null);
    const wait = keepaTokenWait(body, part.asins!.length);
    // Hold every Keepa run until then, so two accounts syncing at once do not overdraw again.
    await exec(
      env.DB,
      "UPDATE control_api_budgets SET next_allowed_at=? WHERE scope_key='keepa' AND operation='products' AND next_allowed_at<?",
      [
        new Date(Date.now() + wait * 1000).toISOString(),
        new Date(Date.now() + wait * 1000).toISOString(),
      ],
    );
    throw new AppError(
      'keepa_tokens',
      'Keepa tokens are used up; waiting for them to refill.',
      429,
      true,
      wait,
    );
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new AppError(
      'keepa_failed',
      'Keepa request failed.',
      response.status,
      response.status === 429 || response.status >= 500,
      60,
    );
  }
  return response;
}
