import { c, defineJob } from '../types';
import type { Row } from '../../types';
// Amazon's catalog entry for each listed ASIN: title, brand, images and its variation parent.
// Studio groups products by parent and shows their images from here. Fetched in batches of 20
// through the Catalog Items API, at most weekly per ASIN, like Keepa product details.
type Rel = { type?: string; parentAsins?: string[]; childAsins?: string[] };
type Img = { variant?: string; link?: string; height?: number; width?: number };
const first = <T>(list: unknown, marketplace: string): T | undefined => {
  const all = Array.isArray(list) ? (list as (Row & { marketplaceId?: string })[]) : [];
  return (all.find((x) => x.marketplaceId === marketplace) ?? all[0]) as T | undefined;
};
export function catalogRow(raw: Row, marketplace: string): Row {
  const summary = first<Row>(raw.summaries, marketplace) ?? {};
  const images = first<{ images?: Img[] }>(raw.images, marketplace)?.images ?? [];
  const rels =
    first<{ relationships?: Rel[] }>(raw.relationships, marketplace)?.relationships ?? [];
  const variation = rels.find((x) => x.type === 'VARIATION');
  // Amazon sends each image in several sizes. Keep the largest per slot (MAIN, PT01, ...).
  const bySlot = new Map<string, Img>();
  for (const img of images)
    if (img.variant && img.link) {
      const had = bySlot.get(img.variant);
      if (!had || (img.width ?? 0) * (img.height ?? 0) > (had.width ?? 0) * (had.height ?? 0))
        bySlot.set(img.variant, img);
    }
  const slots = [...bySlot.entries()]
    .sort(([a], [b]) => (a === 'MAIN' ? -1 : b === 'MAIN' ? 1 : a.localeCompare(b)))
    .map(([variant, img]) => ({ variant, link: img.link, width: img.width, height: img.height }));
  return {
    asin: raw.asin,
    marketplace_id: marketplace,
    title: summary.itemName,
    brand: summary.brand,
    color: summary.color,
    size: summary.size,
    parent_asin: variation?.parentAsins?.[0] ?? null,
    child_count: variation?.childAsins?.length ?? 0,
    main_image: slots[0]?.variant === 'MAIN' ? slots[0].link : null,
    images: slots,
  };
}
export default defineJob({
  name: 'sp_catalog_items',
  version: 1,
  accountKind: 'seller',
  provider: 'sp',
  acquisition: 'direct',
  schedule: 'daily',
  partitionKind: 'entity',
  lookbackDays: 0,
  windowDays: 1,
  lagDays: 1,
  refreshDays: 7,
  write: 'merge',
  columns: {
    asin: c('text', 'asin'),
    marketplace_id: c('text', 'marketplace_id'),
    title: c('text', 'title'),
    brand: c('text', 'brand'),
    color: c('text', 'color'),
    size: c('text', 'size'),
    parent_asin: c('text', 'parent_asin'),
    child_count: c('bigint', 'child_count'),
    main_image: c('text', 'main_image'),
    images: c('jsonb', 'images'),
  },
  key: ['asin', 'marketplace_id'],
  format: 'json',
  jsonPaths: ['$.items.*'],
  dependencies: ['sp_listings'],
  description:
    'Catalog entry per listed ASIN: title, brand, images by slot and variation parent; fetched at most weekly.',
  mapper: (raw, a, _p, part) => catalogRow(raw, part.options?.marketplace ?? a.marketplace_id),
});
