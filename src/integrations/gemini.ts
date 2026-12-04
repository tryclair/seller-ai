import { AppError } from '../errors';
import type { IntegrationDef, Secret } from './types';
import { type ImageRequest, type ImageResult, toBase64, fromBase64, imageFailed } from './images';
// Google's Gemini image model, used by Studio to make listing images from a product photo.
// Claude may also list the models through integration_call; nothing here can spend credits
// except Studio's own generate call below.
const BASE = 'https://generativelanguage.googleapis.com/v1beta';
export const GEMINI_DEFAULT_MODEL = 'gemini-nano-banana-2.1';
const rejected = () =>
  new AppError('key_rejected', 'Google did not accept this key. Check it and try again.', 400);
const unreachable = () =>
  new AppError('check_unreachable', 'Google did not answer. Try again in a minute.', 503);
export const gemini: IntegrationDef = {
  id: 'gemini',
  name: 'Google Gemini',
  color: '#1a73e8',
  blurb: 'Makes listing and A+ images in Studio from your product photos.',
  open: { label: 'Open Google AI Studio', url: 'https://aistudio.google.com/apikey' },
  steps: [
    'Sign in with your Google account and click **Create API key**.',
    'Pick a Google Cloud project with billing turned on. Image generation is paid per image.',
    'Copy the key.',
  ],
  fields: [
    { name: 'key', label: 'API key', secret: true },
    { name: 'model', label: 'Image model', secret: false, default: GEMINI_DEFAULT_MODEL },
  ],
  done: 'Studio can now make images with Gemini, about $0.05 each.',
  syncs: false,
  async check(secret) {
    let response: Response;
    try {
      response = await fetch(`${BASE}/models/${encodeURIComponent(model(secret))}`, {
        headers: { 'x-goog-api-key': secret.key! },
        signal: AbortSignal.timeout(15000),
      });
    } catch {
      throw unreachable();
    }
    await response.body?.cancel();
    if (response.ok) return;
    if (response.status === 404)
      throw new AppError(
        'model_unknown',
        `Google has no model called ${model(secret)}. Check the model name, or leave it as ${GEMINI_DEFAULT_MODEL}.`,
        400,
      );
    if (response.status === 400 || response.status === 401 || response.status === 403)
      throw rejected();
    throw unreachable();
  },
  api: {
    base: BASE,
    docs: 'https://aistudio.google.com/docs/image-generation',
    auth: (secret) => ({ headers: { 'x-goog-api-key': secret.key! } }),
    allow: [
      {
        method: 'GET',
        path: /^\/models$/,
        note: 'Lists the models this key can use. Free. Query: pageSize, pageToken.',
      },
    ],
    notes:
      'Studio uses this key to make images. Each image costs about $0.03 to $0.11 depending on size. Claude should not generate images through integration_call.',
  },
};
const model = (secret: Secret) => secret.model?.trim() || GEMINI_DEFAULT_MODEL;
type Part = { text?: string; inlineData?: { mimeType?: string; data?: string } };
// One image per call. Studio makes four options as four calls.
export async function geminiImage(secret: Secret, req: ImageRequest): Promise<ImageResult> {
  let response: Response;
  try {
    response = await fetch(`${BASE}/models/${encodeURIComponent(model(secret))}:generateContent`, {
      method: 'POST',
      headers: { 'x-goog-api-key': secret.key!, 'content-type': 'application/json' },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              { text: req.prompt },
              { inline_data: { mime_type: req.mime, data: toBase64(req.image) } },
            ],
          },
        ],
        generationConfig: {
          responseModalities: ['IMAGE'],
          imageConfig: { aspectRatio: req.wide ? '16:9' : '1:1' },
        },
      }),
      signal: AbortSignal.timeout(180000),
    });
  } catch {
    throw imageFailed('Gemini did not answer in time. Try again.');
  }
  const body = (await response.json().catch(() => null)) as {
    candidates?: { content?: { parts?: Part[] }; finishReason?: string }[];
    promptFeedback?: { blockReason?: string };
    error?: { message?: string; status?: string };
  } | null;
  if (!response.ok) {
    if (response.status === 400 || response.status === 401 || response.status === 403)
      throw imageFailed('Google did not accept the Gemini key. Check it on the Integrations page.');
    if (response.status === 429)
      throw imageFailed('Gemini is busy or your quota is used up. Try again in a minute.');
    throw imageFailed('Gemini could not make this image. Try again.');
  }
  if (body?.promptFeedback?.blockReason)
    throw imageFailed('Gemini declined this request. Try a different image type or note.');
  // The model may return thought images first; the last image is the final one.
  const images = (body?.candidates?.[0]?.content?.parts ?? []).filter((p) => p.inlineData?.data);
  const last = images.at(-1)?.inlineData;
  if (!last?.data) throw imageFailed('Gemini returned no image. Try again.');
  return { bytes: fromBase64(last.data), mime: last.mimeType || 'image/png' };
}
