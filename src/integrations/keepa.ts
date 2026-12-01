import { AppError } from '../errors';
import type { IntegrationDef } from './types';
export const keepa: IntegrationDef = {
  id: 'keepa',
  name: 'Keepa',
  logo: 'keepa.png',
  blurb: 'Price, sales rank and rating history for your products and competitors.',
  open: { label: 'Open Keepa', url: 'https://keepa.com/#!api' },
  steps: [
    'Sign in to Keepa. The page opens on **API Access**.',
    'Copy the long key under **Private API access key**.',
  ],
  fields: [{ name: 'key', label: 'API key', secret: true }],
  done: 'Product details start downloading within a minute.',
  syncs: true,
  async check(secret) {
    let response: Response;
    try {
      response = await fetch('https://api.keepa.com/token?key=' + encodeURIComponent(secret.key!), {
        signal: AbortSignal.timeout(15000),
      });
    } catch {
      throw new AppError('check_unreachable', 'Keepa did not answer. Try again in a minute.', 503);
    }
    await response.body?.cancel();
    if ([400, 401, 403].includes(response.status))
      throw new AppError(
        'key_rejected',
        'Keepa did not accept this key. Check it and try again.',
        400,
      );
    if (!response.ok)
      throw new AppError('check_unreachable', 'Keepa did not answer. Try again in a minute.', 503);
  },
  api: {
    base: 'https://api.keepa.com',
    docs: 'https://keepa.com/api-docs/',
    auth: (secret) => ({ query: { key: secret.key! } }),
    allow: [
      {
        method: 'GET',
        path: /^\/product$/,
        note: 'Product data by asin (comma list, max 100) and domain (1 US, 2 UK, 3 DE, 4 FR, 5 JP, 6 CA, 8 IT, 9 ES, 10 IN, 11 MX).',
      },
      { method: 'GET', path: /^\/search$/, note: 'Product search: type=product, term, domain.' },
      {
        method: 'GET',
        path: /^\/bestsellers$/,
        note: 'Best seller ASINs for a category id and domain.',
      },
      {
        method: 'GET',
        path: /^\/category$/,
        note: 'Category tree lookup: category, domain, parents.',
      },
      { method: 'GET', path: /^\/seller$/, note: 'Seller details: seller id(s) and domain.' },
      { method: 'GET', path: /^\/query$/, note: 'Product Finder: domain and selection (JSON).' },
      { method: 'GET', path: /^\/token$/, note: 'Tokens left. Free.' },
    ],
    notes:
      'Every call spends Keepa tokens from the user’s plan (about 1 per product, more with stats or offers). Check /token first for large requests. The nightly product details report already stores the user’s own products; query that table before calling.',
  },
};
