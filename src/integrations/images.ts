import { AppError } from '../errors';
// Shared shapes for the image integrations (gemini.ts, openai.ts) that Studio calls.
export type ImageRequest = {
  prompt: string;
  image: Uint8Array;
  mime: string;
  /** Wide A+ shape instead of a square listing image. */
  wide: boolean;
};
export type ImageResult = { bytes: Uint8Array; mime: string };
export const imageFailed = (message: string) => new AppError('image_failed', message, 502);
export function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000)
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
export function fromBase64(data: string): Uint8Array {
  const s = atob(data);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
