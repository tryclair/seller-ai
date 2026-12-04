import { AppError } from '../errors';
import type { IntegrationDef, Secret } from './types';
import { type ImageRequest, type ImageResult, toBase64, fromBase64, imageFailed } from './images';
// OpenAI's image model, used by Studio to make listing images from a product photo.
const BASE = 'https://api.openai.com/v1';
export const OPENAI_DEFAULT_MODEL = 'gpt-image-2.6-sunburst';
const rejected = () =>
  new AppError('key_rejected', 'OpenAI did not accept this key. Check it and try again.', 400);
const unreachable = () =>
  new AppError('check_unreachable', 'OpenAI did not answer. Try again in a minute.', 503);
const model = (secret: Secret) => secret.model?.trim() || OPENAI_DEFAULT_MODEL;
export const openai: IntegrationDef = {
  id: 'openai',
  name: 'OpenAI',
  color: '#10a37f',
  blurb: 'Makes listing and A+ images in Studio from your product photos.',
  open: { label: 'Open OpenAI API keys', url: 'https://platform.openai.com/api-keys' },
  steps: [
    'Sign in and click **Create new secret key**. Name it **Sellerinfra**.',
    'Make sure your OpenAI account has billing set up. Image generation is paid per image.',
    'Copy the key (it starts with sk-).',
  ],
  fields: [
    { name: 'key', label: 'Secret key', secret: true },
    { name: 'model', label: 'Image model', secret: false, default: OPENAI_DEFAULT_MODEL },
  ],
  done: 'Studio can now make images with OpenAI.',
  syncs: false,
  async check(secret) {
    let response: Response;
    try {
      response = await fetch(`${BASE}/models/${encodeURIComponent(model(secret))}`, {
        headers: { authorization: `Bearer ${secret.key!}` },
        signal: AbortSignal.timeout(15000),
      });
    } catch {
      throw unreachable();
    }
    await response.body?.cancel();
    if (response.ok) return;
    if (response.status === 401 || response.status === 403) throw rejected();
    if (response.status === 404)
      throw new AppError(
        'model_unknown',
        `OpenAI has no model called ${model(secret)} for this key. Check the model name, or leave it as ${OPENAI_DEFAULT_MODEL}.`,
        400,
      );
    throw unreachable();
  },
  api: {
    base: BASE,
    docs: 'https://developers.openai.com/api/docs/guides/image-generation',
    auth: (secret) => ({ headers: { authorization: `Bearer ${secret.key!}` } }),
    allow: [
      { method: 'GET', path: /^\/models$/, note: 'Lists the models this key can use. Free.' },
    ],
    notes:
      'Studio uses this key to make images, paid per image. Claude should not generate images through integration_call.',
  },
};
// One image per call, so the four options arrive one by one instead of after one long wait.
export async function openaiImage(secret: Secret, req: ImageRequest): Promise<ImageResult> {
  let response: Response;
  try {
    response = await fetch(`${BASE}/images/edits`, {
      method: 'POST',
      headers: { authorization: `Bearer ${secret.key!}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: model(secret),
        prompt: req.prompt,
        images: [{ image_url: `data:${req.mime};base64,${toBase64(req.image)}` }],
        n: 1,
        // 1552x960 is exactly Amazon's 970x600 A+ shape.
        size: req.wide ? '1552x960' : '1024x1024',
        quality: 'medium',
        output_format: 'jpeg',
      }),
      signal: AbortSignal.timeout(180000),
    });
  } catch {
    throw imageFailed('OpenAI did not answer in time. Try again.');
  }
  const body = (await response.json().catch(() => null)) as {
    data?: { b64_json?: string }[];
    error?: { code?: string; message?: string };
  } | null;
  if (!response.ok) {
    if (body?.error?.code === 'moderation_blocked')
      throw imageFailed('OpenAI declined this request. Try a different image type or note.');
    if (response.status === 401 || response.status === 403)
      throw imageFailed('OpenAI did not accept the key. Check it on the Integrations page.');
    if (response.status === 429)
      throw imageFailed('OpenAI is busy or your credit is used up. Try again in a minute.');
    throw imageFailed('OpenAI could not make this image. Try again.');
  }
  const data = body?.data?.[0]?.b64_json;
  if (!data) throw imageFailed('OpenAI returned no image. Try again.');
  return { bytes: fromBase64(data), mime: 'image/jpeg' };
}
