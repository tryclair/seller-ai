import { z } from 'zod';
import type { Env } from '../types';
import { all, one, run, now } from '../db/client';
import { account } from '../db/control';
import { AppError, safeError } from '../errors';
import { integrationSecret } from '../integrations';
import { geminiImage } from '../integrations/gemini';
import { openaiImage } from '../integrations/openai';
import type { ImageRequest, ImageResult } from '../integrations/images';
import type { Secret } from '../integrations/types';
import { IMAGE_TYPES, buildPrompt, callouts, imageType } from './types';
// Studio: products grouped by variation parent, and four generated image options per request.
// Products and images come from the Seller Central catalog (sp_catalog_items). Generated images
// live in R2 under studio/<account>/<run>/. Each option is made by its own request, so a slow
// model never holds one request for all four.
export const OPTIONS = 4;
const PAGE = 48;
const PROVIDERS = {
  gemini: { name: 'Google Gemini', make: geminiImage },
  openai: { name: 'OpenAI', make: openaiImage },
} as const;
type Provider = keyof typeof PROVIDERS;
// Product photos are fetched only from Amazon's image hosts, never from a URL a request supplies.
const IMAGE_HOSTS = [
  'm.media-amazon.com',
  'images-na.ssl-images-amazon.com',
  'images-eu.ssl-images-amazon.com',
  'images-fe.ssl-images-amazon.com',
];
const MAX_SOURCE = 15 * 1024 * 1024;
// A running option older than this is treated as abandoned and may be started again.
const STALE_MS = 5 * 60 * 1000;
type Slot = { variant: string; link: string; width?: number; height?: number };
async function sellerAccount(env: Env, id: string) {
  const a = await account(env.DB, id);
  if (a.kind !== 'seller')
    throw new AppError('wrong_account', 'Studio needs a Seller Central account.', 400);
  return a;
}
export async function studioProviders(env: Env) {
  const out: { id: Provider; name: string }[] = [];
  for (const id of Object.keys(PROVIDERS) as Provider[])
    if (await integrationSecret(env, id)) out.push({ id, name: PROVIDERS[id].name });
  return out;
}
export async function studioSetup(env: Env) {
  const accounts = await all<{
    id: string;
    name: string | null;
    business_key: string;
    country_code: string;
  }>(
    env.DB,
    "SELECT id,name,business_key,country_code FROM control_accounts WHERE kind='seller' AND status='active' ORDER BY coalesce(name,business_key)",
  );
  return {
    accounts: accounts.map((a) => ({
      id: a.id,
      name: a.name ?? a.business_key,
      country: a.country_code,
    })),
    providers: await studioProviders(env),
    types: IMAGE_TYPES.map(({ brief: _brief, ...t }) => t),
  };
}
const ListQuery = z.object({
  accountId: z.string().min(1).max(80),
  q: z.string().max(100).optional(),
  filter: z.enum(['all', 'few', 'variations']).default('all'),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});
// One row per parent: its best-selling child stands in for it, like Amazon's default variation.
export async function listStudioProducts(env: Env, input: unknown) {
  const p = ListQuery.parse(input);
  await sellerAccount(env, p.accountId);
  const like = p.q ? `%${p.q.replace(/[%_\\]/g, (c) => '\\' + c)}%` : null;
  const rows = await all<{
    parent: string;
    asin: string;
    title: string | null;
    brand: string | null;
    main_image: string | null;
    image_count: number;
    variations: number;
    units: number;
    matched: string | null;
    total: number;
  }>(
    env.DB,
    `WITH sales AS (
       SELECT child_asin AS asin, sum(units_ordered) AS units FROM sales_daily
       WHERE account_id=?1 AND report_date>=date('now','-30 days') GROUP BY child_asin),
     fam AS (
       SELECT coalesce(c.parent_asin,c.asin) AS parent, c.asin, c.title, c.brand, c.main_image,
         coalesce(json_array_length(c.images),0) AS image_count, coalesce(s.units,0) AS units,
         count(*) OVER w AS variations, sum(coalesce(s.units,0)) OVER w AS family_units,
         row_number() OVER (PARTITION BY coalesce(c.parent_asin,c.asin)
           ORDER BY coalesce(s.units,0) DESC, c.main_image IS NULL, c.asin) AS rk
       FROM sp_catalog_items c LEFT JOIN sales s ON s.asin=c.asin
       WHERE c.account_id=?1
       WINDOW w AS (PARTITION BY coalesce(c.parent_asin,c.asin))),
     -- A search matches a family when any of its variations matches, not only the one on the tile.
     hit AS (
       SELECT parent, max(rk=1) AS on_tile, min(asin) AS matched FROM fam
       WHERE title LIKE ?2 ESCAPE '\\' OR asin LIKE ?2 ESCAPE '\\' OR parent LIKE ?2 ESCAPE '\\'
       GROUP BY parent),
     picked AS (
       SELECT f.*, CASE WHEN h.on_tile THEN NULL ELSE h.matched END AS matched
       FROM fam f LEFT JOIN hit h ON h.parent=f.parent
       WHERE f.rk=1
         AND (?2 IS NULL OR h.parent IS NOT NULL)
         AND (?3<>'few' OR f.image_count<7)
         AND (?3<>'variations' OR f.variations>1))
     SELECT parent, asin, title, brand, main_image, image_count, variations, family_units AS units,
       matched, count(*) OVER () AS total
     FROM picked ORDER BY family_units DESC, parent LIMIT ?4 OFFSET ?5`,
    [p.accountId, like, p.filter, PAGE, (p.page - 1) * PAGE],
  );
  const synced = await one<{ n: number }>(
    env.DB,
    'SELECT count(*) AS n FROM sp_catalog_items WHERE account_id=?',
    [p.accountId],
  );
  return {
    page: p.page,
    pageSize: PAGE,
    total: Number(rows[0]?.total ?? 0),
    catalogSynced: Number(synced?.n ?? 0) > 0,
    products: rows.map((r) => ({
      parent: r.parent,
      asin: r.asin,
      title: r.title,
      brand: r.brand,
      mainImage: r.main_image,
      imageCount: Number(r.image_count),
      variations: Number(r.variations),
      units30: Number(r.units),
      // The variation the search found, when it is not the one on the tile.
      matched: r.matched,
    })),
  };
}
const images = (raw: string | null): Slot[] => {
  try {
    const list = JSON.parse(raw ?? '[]') as Slot[];
    return Array.isArray(list) ? list.filter((x) => x && typeof x.link === 'string') : [];
  } catch {
    return [];
  }
};
// A parent and its variations, best sellers first, with each one's listing images.
export async function getStudioProduct(env: Env, accountId: string, asin: string) {
  await sellerAccount(env, accountId);
  const anchor = await one<{ parent_asin: string | null }>(
    env.DB,
    'SELECT parent_asin FROM sp_catalog_items WHERE account_id=? AND (asin=? OR parent_asin=?) LIMIT 1',
    [accountId, asin, asin],
  );
  if (!anchor) throw new AppError('not_found', 'That product is not in your catalog yet.', 404);
  const parent = (await one(
    env.DB,
    'SELECT 1 FROM sp_catalog_items WHERE account_id=? AND parent_asin=? LIMIT 1',
    [accountId, asin],
  ))
    ? asin
    : (anchor.parent_asin ?? asin);
  const kids = await all<{
    asin: string;
    title: string | null;
    brand: string | null;
    color: string | null;
    size: string | null;
    main_image: string | null;
    images: string | null;
    units: number;
  }>(
    env.DB,
    `SELECT c.asin,c.title,c.brand,c.color,c.size,c.main_image,c.images,
       coalesce((SELECT sum(units_ordered) FROM sales_daily s WHERE s.account_id=c.account_id
         AND s.child_asin=c.asin AND s.report_date>=date('now','-30 days')),0) AS units
     FROM sp_catalog_items c WHERE c.account_id=? AND coalesce(c.parent_asin,c.asin)=?
     ORDER BY units DESC, c.main_image IS NULL, c.asin`,
    [accountId, parent],
  );
  return {
    parent,
    variations: kids.map((k) => ({
      asin: k.asin,
      title: k.title,
      brand: k.brand,
      label: [k.color, k.size].filter(Boolean).join(' · ') || k.asin,
      images: images(k.images),
      units30: Number(k.units),
      callouts: callouts(k.title),
    })),
    runs: await listRuns(env, accountId, parent),
  };
}
type RunRow = {
  id: string;
  asin: string;
  image_type: string;
  provider: string;
  notes: string | null;
  source_image: string;
  created_at: string;
};
type ImageRow = {
  run_id: string;
  n: number;
  status: string;
  message: string | null;
  saved: number;
  mime: string | null;
};
function runView(r: RunRow, imgs: ImageRow[]) {
  return {
    id: r.id,
    asin: r.asin,
    type: r.image_type,
    typeName: imageType(r.image_type)?.name ?? r.image_type,
    provider: r.provider,
    notes: r.notes,
    sourceImage: r.source_image,
    createdAt: r.created_at,
    options: Array.from({ length: OPTIONS }, (_, n) => {
      const i = imgs.find((x) => x.run_id === r.id && x.n === n);
      return {
        n,
        status: (i?.status ?? 'pending') as 'pending' | 'running' | 'done' | 'failed',
        message: i?.message ?? null,
        saved: !!i?.saved,
        url: i?.status === 'done' ? `/ui/api/studio/runs/${r.id}/options/${n}/image` : null,
      };
    }),
  };
}
async function listRuns(env: Env, accountId: string, parent: string) {
  const runs = await all<RunRow>(
    env.DB,
    'SELECT * FROM control_studio_runs WHERE account_id=? AND parent_asin=? ORDER BY created_at DESC LIMIT 20',
    [accountId, parent],
  );
  if (!runs.length) return [];
  const imgs = await all<ImageRow>(
    env.DB,
    'SELECT run_id,n,status,message,saved,mime FROM control_studio_images WHERE run_id IN (SELECT value FROM json_each(?))',
    [JSON.stringify(runs.map((r) => r.id))],
  );
  return runs.map((r) => runView(r, imgs));
}
export async function getStudioRun(env: Env, id: string) {
  const r = await one<RunRow>(env.DB, 'SELECT * FROM control_studio_runs WHERE id=?', [id]);
  if (!r) throw new AppError('not_found', 'That image request does not exist.', 404);
  const imgs = await all<ImageRow>(
    env.DB,
    'SELECT run_id,n,status,message,saved,mime FROM control_studio_images WHERE run_id=?',
    [id],
  );
  return runView(r, imgs);
}
const RunInput = z
  .object({
    accountId: z.string().min(1).max(80),
    asin: z.string().regex(/^[A-Z0-9]{10}$/),
    type: z.string().min(1).max(40),
    source: z.string().url().max(500),
    notes: z.string().max(500).default(''),
    provider: z.enum(['gemini', 'openai']),
  })
  .strict();
export async function createStudioRun(env: Env, input: unknown) {
  const p = RunInput.parse(input);
  await sellerAccount(env, p.accountId);
  if (!imageType(p.type)) throw new AppError('invalid_input', 'Pick an image type.', 400);
  const item = await one<{ parent_asin: string | null; images: string | null }>(
    env.DB,
    'SELECT parent_asin,images FROM sp_catalog_items WHERE account_id=? AND asin=?',
    [p.accountId, p.asin],
  );
  if (!item) throw new AppError('not_found', 'That product is not in your catalog yet.', 404);
  // The source must be one of this product's own listing photos.
  if (!images(item.images).some((x) => x.link === p.source))
    throw new AppError(
      'invalid_input',
      'Pick one of this product’s own photos to start from.',
      400,
    );
  if (!(await integrationSecret(env, p.provider)))
    throw new AppError(
      'not_connected',
      `${PROVIDERS[p.provider].name} is not connected. Add its key on the Integrations page.`,
      409,
    );
  const id = 'img_' + crypto.randomUUID().replaceAll('-', '').slice(0, 20);
  await env.DB.batch([
    env.DB.prepare(
      'INSERT INTO control_studio_runs(id,account_id,asin,parent_asin,image_type,source_image,notes,provider,created_at) VALUES(?,?,?,?,?,?,?,?,?)',
    ).bind(
      id,
      p.accountId,
      p.asin,
      item.parent_asin ?? p.asin,
      p.type,
      p.source,
      p.notes,
      p.provider,
      now(),
    ),
    ...Array.from({ length: OPTIONS }, (_, n) =>
      env.DB.prepare('INSERT INTO control_studio_images(run_id,n) VALUES(?,?)').bind(id, n),
    ),
  ]);
  return getStudioRun(env, id);
}
async function sourcePhoto(url: string): Promise<{ bytes: Uint8Array; mime: string }> {
  const target = new URL(url);
  if (target.protocol !== 'https:' || !IMAGE_HOSTS.includes(target.hostname))
    throw new AppError('invalid_input', 'The source photo must be an Amazon product image.', 400);
  const response = await fetch(target, { signal: AbortSignal.timeout(30000) });
  if (!response.ok) {
    await response.body?.cancel();
    throw new AppError(
      'source_unavailable',
      'Amazon did not send the product photo. Try again.',
      502,
      true,
    );
  }
  const mime = (response.headers.get('content-type') ?? 'image/jpeg').split(';')[0]!.trim();
  if (!/^image\/(jpeg|png|webp)$/.test(mime)) {
    await response.body?.cancel();
    throw new AppError(
      'source_unavailable',
      'The product photo is not a JPEG, PNG or WebP image.',
      422,
    );
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length > MAX_SOURCE)
    throw new AppError('source_too_large', 'The product photo is larger than 15 MB.', 422);
  return { bytes, mime };
}
// Makes one option. Safe to call twice: only a pending, failed or abandoned option is started.
export async function makeStudioOption(env: Env, runId: string, n: number) {
  if (!Number.isInteger(n) || n < 0 || n >= OPTIONS)
    throw new AppError('not_found', 'That option does not exist.', 404);
  const r = await one<RunRow & { account_id: string }>(
    env.DB,
    'SELECT * FROM control_studio_runs WHERE id=?',
    [runId],
  );
  if (!r) throw new AppError('not_found', 'That image request does not exist.', 404);
  const started = now();
  const claimed = await run(
    env.DB,
    `UPDATE control_studio_images SET status='running',started_at=?,message=NULL
     WHERE run_id=? AND n=? AND (status IN ('pending','failed') OR (status='running' AND started_at<?))`,
    [started, runId, n, new Date(Date.now() - STALE_MS).toISOString()],
  );
  if (!claimed) return getStudioRun(env, runId);
  const fence = 'AND started_at=?';
  try {
    const provider = r.provider as Provider;
    const secret = (await integrationSecret(env, provider)) as Secret | undefined;
    if (!secret)
      throw new AppError(
        'not_connected',
        `${PROVIDERS[provider]?.name ?? 'The image service'} is not connected.`,
        409,
      );
    const t = imageType(r.image_type)!;
    const item = await one<{ title: string | null }>(
      env.DB,
      'SELECT title FROM sp_catalog_items WHERE account_id=? AND asin=?',
      [r.account_id, r.asin],
    );
    const photo = await sourcePhoto(r.source_image);
    const req: ImageRequest = {
      prompt: buildPrompt(t, item?.title ?? null, r.notes ?? '', n),
      image: photo.bytes,
      mime: photo.mime,
      wide: !!t.wide,
    };
    const out: ImageResult = await PROVIDERS[provider].make(secret, req);
    const ext = out.mime === 'image/png' ? 'png' : out.mime === 'image/webp' ? 'webp' : 'jpg';
    const key = `studio/${r.account_id}/${runId}/${n}-${crypto.randomUUID().slice(0, 8)}.${ext}`;
    await env.RAW.put(key, out.bytes, { httpMetadata: { contentType: out.mime } });
    await run(
      env.DB,
      `UPDATE control_studio_images SET status='done',r2_key=?,mime=?,done_at=? WHERE run_id=? AND n=? ${fence}`,
      [key, out.mime, now(), runId, n, started],
    );
  } catch (error) {
    await run(
      env.DB,
      `UPDATE control_studio_images SET status='failed',message=?,done_at=? WHERE run_id=? AND n=? ${fence}`,
      [safeError(error).message, now(), runId, n, started],
    );
  }
  return getStudioRun(env, runId);
}
export async function studioImage(env: Env, runId: string, n: number, download: boolean) {
  const row = await one<{
    r2_key: string | null;
    mime: string | null;
    asin: string;
    image_type: string;
  }>(
    env.DB,
    `SELECT i.r2_key,i.mime,r.asin,r.image_type FROM control_studio_images i JOIN control_studio_runs r ON r.id=i.run_id
     WHERE i.run_id=? AND i.n=? AND i.status='done'`,
    [runId, n],
  );
  const obj = row?.r2_key ? await env.RAW.get(row.r2_key) : null;
  if (!row || !obj) throw new AppError('not_found', 'That image is not ready.', 404);
  const ext = row.mime === 'image/png' ? 'png' : row.mime === 'image/webp' ? 'webp' : 'jpg';
  const headers: Record<string, string> = {
    'content-type': row.mime ?? 'image/jpeg',
    'cache-control': 'private, max-age=86400',
    'x-content-type-options': 'nosniff',
  };
  if (download)
    headers['content-disposition'] =
      `attachment; filename="${row.asin}-${row.image_type}-${n + 1}.${ext}"`;
  return new Response(obj.body, { headers });
}
export async function saveStudioOption(env: Env, runId: string, n: number, body: unknown) {
  const { saved } = z.object({ saved: z.boolean() }).strict().parse(body);
  const changed = await run(
    env.DB,
    "UPDATE control_studio_images SET saved=? WHERE run_id=? AND n=? AND status='done'",
    [saved ? 1 : 0, runId, n],
  );
  if (!changed) throw new AppError('not_found', 'That image is not ready.', 404);
  return getStudioRun(env, runId);
}
