import { IMAGE_SLOTS, imageAttribute, type ImageSlot } from './images';
import type { Account, Env } from '../types';
import { spHost } from '../amazon/marketplaces';
import { AppError } from '../errors';
import { changeRequest } from './http';
import type { ChangeItem } from './types';
// Seller Central listings through the Listings Items API (2021-08-01). The connected app needs the
// "Product Listing" role; without it Amazon answers 403 and the user is told in plain words.
const url = (a: Account, sku: string, query: string) =>
  `${spHost(a.region)}/listings/2021-08-01/items/${encodeURIComponent(a.amazon_id)}/${encodeURIComponent(sku)}?marketplaceIds=${a.marketplace_id}&${query}`;
export type ListingNow = {
  productType: string;
  title: string | null;
  price: number | null;
  currency: string;
  quantity: number | null;
  fulfilledByAmazon: boolean;
  bullets: string[];
  description: string | null;
  language: string;
  // The image link in each slot that has one.
  images: Partial<Record<ImageSlot, string>>;
};
const noRole = () =>
  new AppError(
    'listing_access_denied',
    'Your Amazon connection does not allow listing changes. The Seller Central app needs the Product Listing permission.',
    403,
  );
type TextValue = { value?: string; language_tag?: string }[];
export async function getListing(env: Env, a: Account, sku: string): Promise<ListingNow | null> {
  let response: Response;
  try {
    response = await changeRequest(
      env,
      a,
      'sp',
      'getListingsItem',
      url(a, sku, 'includedData=summaries,attributes,offers,fulfillmentAvailability'),
      {},
    );
  } catch (error) {
    if (error instanceof AppError && error.status === 404) return null;
    if (error instanceof AppError && error.status === 403) throw noRole();
    throw error;
  }
  const data = (await response.json()) as {
    summaries?: { productType?: string; itemName?: string }[];
    attributes?: Record<string, unknown>;
    offers?: { offerType?: string; price?: { amount?: string | number; currencyCode?: string } }[];
    fulfillmentAvailability?: { fulfillmentChannelCode?: string; quantity?: number }[];
  };
  const attrs = data.attributes ?? {};
  const text = (name: string) => (attrs[name] as TextValue | undefined) ?? [];
  const offer = data.offers?.find((o) => o.offerType !== 'B2B') ?? data.offers?.[0];
  const merchant = data.fulfillmentAvailability?.find(
    (f) => f.fulfillmentChannelCode === 'DEFAULT',
  );
  return {
    productType: data.summaries?.[0]?.productType ?? 'PRODUCT',
    title: text('item_name')[0]?.value ?? data.summaries?.[0]?.itemName ?? null,
    price: offer?.price?.amount !== undefined ? Number(offer.price.amount) : null,
    currency: offer?.price?.currencyCode ?? a.currency_code,
    quantity: merchant?.quantity ?? null,
    fulfilledByAmazon: !merchant && !!data.fulfillmentAvailability?.length,
    bullets: text('bullet_point')
      .map((b) => b.value ?? '')
      .filter(Boolean),
    description: text('product_description')[0]?.value ?? null,
    language:
      text('item_name')[0]?.language_tag ?? text('bullet_point')[0]?.language_tag ?? 'en_US',
    images: Object.fromEntries(
      IMAGE_SLOTS.flatMap((slot) => {
        const v = (attrs[imageAttribute(slot)] as { media_location?: string }[] | undefined)?.[0]
          ?.media_location;
        return v ? [[slot, v]] : [];
      }),
    ),
  };
}
type ListingChange = Extract<
  ChangeItem,
  { type: 'listing_price' | 'listing_quantity' | 'listing_text' | 'listing_image' }
>;
export function patchFor(a: Account, change: ListingChange, now: ListingNow) {
  const m = a.marketplace_id,
    t = (value: string) => ({ value, language_tag: now.language, marketplace_id: m });
  const patches: { op: string; path: string; value: unknown[] }[] = [];
  if (change.type === 'listing_price')
    patches.push({
      op: 'merge',
      path: '/attributes/purchasable_offer',
      value: [
        {
          marketplace_id: m,
          currency: now.currency,
          audience: 'ALL',
          our_price: [{ schedule: [{ value_with_tax: change.price }] }],
        },
      ],
    });
  if (change.type === 'listing_quantity')
    patches.push({
      op: 'merge',
      path: '/attributes/fulfillment_availability',
      value: [{ fulfillment_channel_code: 'DEFAULT', quantity: change.quantity }],
    });
  if (change.type === 'listing_text') {
    if (change.title)
      patches.push({ op: 'replace', path: '/attributes/item_name', value: [t(change.title)] });
    if (change.bullets)
      patches.push({
        op: 'replace',
        path: '/attributes/bullet_point',
        value: change.bullets.map(t),
      });
    if (change.description)
      patches.push({
        op: 'replace',
        path: '/attributes/product_description',
        value: [t(change.description)],
      });
  }
  if (change.type === 'listing_image')
    patches.push({
      op: 'replace',
      path: '/attributes/' + imageAttribute(change.slot),
      value: [{ media_location: change.url, marketplace_id: m }],
    });
  return { productType: now.productType, patches };
}
// Sends the patch, or with preview only asks Amazon whether it would be accepted.
export async function patchListing(
  env: Env,
  a: Account,
  sku: string,
  body: ReturnType<typeof patchFor>,
  preview: boolean,
) {
  let response: Response;
  try {
    response = await changeRequest(
      env,
      a,
      'sp',
      'patchListingsItem',
      url(a, sku, preview ? 'mode=VALIDATION_PREVIEW' : 'includedData=issues'),
      {
        method: 'PATCH',
        body: JSON.stringify(body),
      },
    );
  } catch (error) {
    if (error instanceof AppError && error.status === 403) throw noRole();
    throw error;
  }
  const data = (await response.json()) as {
    status?: 'ACCEPTED' | 'INVALID' | 'VALID';
    submissionId?: string;
    issues?: { severity?: string; message?: string }[];
  };
  const problem = data.issues?.find((i) => i.severity === 'ERROR');
  return {
    ok: data.status === 'ACCEPTED' || data.status === 'VALID',
    submissionId: data.submissionId,
    message:
      problem?.message ??
      (data.status === 'INVALID' ? 'Amazon did not accept this listing change.' : undefined),
  };
}
