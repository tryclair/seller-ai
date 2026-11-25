import type { Account, Env, Part, Run } from '../types';
import { marketplace } from './marketplaces';
import { assertClaim } from '../db/control';
import { apiPermit } from '../control/limits';
import { AppError } from '../errors';
import { keepaKey } from '../integrations';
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
