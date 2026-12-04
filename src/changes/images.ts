import { AppError } from '../errors';
// Listing images. Amazon does not take an image file: it downloads the image from a public https
// link. The seller puts the image on Imgur or Dropbox (or any public host that serves the image
// itself) and pastes the link. Before a proposal we turn share links into direct image links,
// download the image once and check it, so Amazon gets a link that works.

export const IMAGE_SLOTS = ['main', '1', '2', '3', '4', '5', '6', '7', '8', 'swatch'] as const;
export type ImageSlot = (typeof IMAGE_SLOTS)[number];
// Amazon's listing attribute for each slot.
export const imageAttribute = (slot: ImageSlot) =>
  slot === 'main'
    ? 'main_product_image_locator'
    : slot === 'swatch'
      ? 'swatch_product_image_locator'
      : `other_product_image_locator_${slot}`;
export const slotName = (slot: ImageSlot) =>
  slot === 'main' ? 'main image' : slot === 'swatch' ? 'swatch image' : `image ${slot}`;

const MAX_BYTES = 10 * 1024 * 1024; // Amazon's limit per image.
const MIN_SIDE = 500; // Amazon refuses smaller images.
const ZOOM_SIDE = 1000; // Below this the product page cannot zoom.

const refuse = (message: string) => new AppError('image_link', message, 400);

// The share link a seller copies, turned into a link that returns the image itself.
export function directImageUrl(link: string): string {
  let u: URL;
  try {
    u = new URL(link.trim());
  } catch {
    throw refuse('That image link is not a web address. Paste the full https link.');
  }
  if (u.protocol !== 'https:') throw refuse('Use an https image link.');
  const host = u.hostname.toLowerCase();
  if (privateHost(host)) throw refuse('Use a public image link, not a local one.');
  if (host === 'drive.google.com' || host === 'docs.google.com' || host === 'photos.google.com')
    throw refuse(
      'Google Drive and Photos links do not work for Amazon. Upload the image to Imgur or Dropbox and paste that link.',
    );
  if (host === 'dropbox.com' || host === 'www.dropbox.com') {
    // A share link opens a preview page; raw=1 returns the file.
    u.searchParams.delete('dl');
    u.searchParams.set('raw', '1');
    return u.toString();
  }
  if (host === 'imgur.com' || host === 'www.imgur.com' || host === 'm.imgur.com') {
    const id = /^\/([A-Za-z0-9]{5,10})(?:\.[a-z]+)?\/?$/.exec(u.pathname)?.[1];
    if (!id)
      throw refuse(
        'That is an Imgur album or gallery. Open the single image, right-click it, choose "Copy image address", and paste that link.',
      );
    return `https://i.imgur.com/${id}.jpg`;
  }
  return u.toString();
}
// Hosts that point back at this machine or a private network. Amazon could never reach them, and
// the engine must not be used to read them.
function privateHost(host: string) {
  const h = host.replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local')) return true;
  if (h.endsWith('.internal') || h.endsWith('.test') || !h.includes('.')) return true;
  if (h.includes(':')) return true; // any IPv6 literal
  const ip = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(h);
  if (!ip) return false;
  const [a, b] = [Number(ip[1]), Number(ip[2])];
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    a >= 224
  );
}

export interface ImageInfo {
  url: string;
  format: 'jpeg' | 'png' | 'gif';
  width: number;
  height: number;
  bytes: number;
}
// Width and height from the first bytes of a JPEG, PNG or GIF.
export function imageSize(b: Uint8Array): Omit<ImageInfo, 'url' | 'bytes'> | null {
  const at = (i: number) => b[i] ?? 0;
  if (at(0) === 0x89 && at(1) === 0x50 && at(2) === 0x4e && at(3) === 0x47)
    return {
      format: 'png',
      width: ((at(16) << 24) | (at(17) << 16) | (at(18) << 8) | at(19)) >>> 0,
      height: ((at(20) << 24) | (at(21) << 16) | (at(22) << 8) | at(23)) >>> 0,
    };
  if (at(0) === 0x47 && at(1) === 0x49 && at(2) === 0x46)
    return { format: 'gif', width: at(6) | (at(7) << 8), height: at(8) | (at(9) << 8) };
  if (at(0) === 0xff && at(1) === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (at(i) !== 0xff) return null;
      const marker = at(i + 1);
      const length = (at(i + 2) << 8) | at(i + 3);
      // Start-of-frame markers hold the size; C4, C8 and CC are other tables.
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker))
        return {
          format: 'jpeg',
          height: (at(i + 5) << 8) | at(i + 6),
          width: (at(i + 7) << 8) | at(i + 8),
        };
      i += 2 + length;
    }
  }
  return null;
}
// Downloads the image once and checks what Amazon checks, so a bad link fails at proposal time.
export async function checkImage(link: string): Promise<ImageInfo> {
  const url = directImageUrl(link);
  let response: Response;
  try {
    response = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(20000) });
  } catch {
    throw refuse(
      'Could not download the image from that link. Check it opens in a private window.',
    );
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw refuse(
      `The image link answered ${response.status}. Make sure it is shared publicly (anyone with the link).`,
    );
  }
  const type = (response.headers.get('content-type') ?? '').toLowerCase();
  if (type.startsWith('text/html')) {
    await response.body?.cancel();
    throw refuse(
      'That link opens a web page, not the image. Use the direct image link (on Imgur: right-click the image, "Copy image address").',
    );
  }
  const declared = Number(response.headers.get('content-length') ?? 0);
  if (declared > MAX_BYTES) {
    await response.body?.cancel();
    throw refuse('The image is larger than 10 MB, which Amazon does not accept.');
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length > MAX_BYTES)
    throw refuse('The image is larger than 10 MB, which Amazon does not accept.');
  const size = imageSize(bytes);
  if (!size) throw refuse('That link is not a JPEG, PNG or GIF image.');
  if (Math.max(size.width, size.height) < MIN_SIDE)
    throw refuse(
      `The image is ${size.width}×${size.height} px. Amazon needs at least ${MIN_SIDE} px on the longest side, and ${ZOOM_SIDE} px or more for zoom.`,
    );
  return { url, bytes: bytes.length, ...size };
}
export const zoomable = (i: { width: number; height: number }) =>
  Math.max(i.width, i.height) >= ZOOM_SIDE;
