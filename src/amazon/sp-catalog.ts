import type { Account, Env, Part, Run } from '../types';
import { spHost } from './marketplaces';
import { amazonRequest } from './request';
import { AppError } from '../errors';
// Catalog Items API: up to 20 ASINs per call. The request helper paces calls per seller.
export const CATALOG_BATCH = 20;
// One run fetches at most this many batches (8,000 ASINs); the rest wait for the next day's run.
export const CATALOG_MAX_PARTS = 400;
export async function catalogItems(env: Env, a: Account, r: Run, part: Part) {
  const asins = part.asins ?? [];
  if (!asins.length || asins.length > CATALOG_BATCH)
    throw new AppError('invalid_part', 'A catalog part needs 1 to 20 ASINs.', 422);
  const params = new URLSearchParams({
    identifiers: asins.join(','),
    identifiersType: 'ASIN',
    marketplaceIds: part.options?.marketplace ?? a.marketplace_id,
    includedData: 'summaries,images,relationships',
    pageSize: String(CATALOG_BATCH),
  });
  try {
    return await amazonRequest(
      env,
      a,
      r,
      'sp',
      'searchCatalogItems',
      `${spHost(a.region)}/catalog/2022-04-01/items?${params}`,
    );
  } catch (error) {
    if (error instanceof AppError && error.status === 403)
      throw new AppError(
        'catalog_access_denied',
        'Your Amazon connection does not allow catalog reads. The Seller Central app needs the Product Listing permission.',
        403,
      );
    throw error;
  }
}
