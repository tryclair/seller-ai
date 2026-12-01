import { createHash } from 'node:crypto';
import type { Env, RawManifest } from '../types';
import type { BlobStore, UploadedPart } from '../platform/types';
import { AppError } from '../errors';
const PART = 8 * 1024 * 1024;
export async function archive(
  env: Env,
  sourceId: string,
  response: Response,
  meta: Omit<RawManifest, 'version' | 'rawKey' | 'bytes' | 'checksum'>,
): Promise<string> {
  const manifestKey = `raw/${meta.accountId}/${meta.job}/${sourceId}/manifest.json`;
  if (await env.RAW.head(manifestKey)) return manifestKey;
  if (!response.ok || !response.body)
    throw new AppError('download_failed', 'Source download failed.', 502, true);
  const rawKey = `raw/${meta.accountId}/${meta.job}/${sourceId}/body`,
    hash = createHash('sha256');
  const upload = await env.RAW.createMultipartUpload(rawKey, {
    httpMetadata: {
      contentType: response.headers.get('content-type') ?? 'application/octet-stream',
    },
  });
  const reader = response.body.getReader(),
    parts: UploadedPart[] = [];
  const prefix: number[] = [];
  let buffer = new Uint8Array(PART),
    used = 0,
    bytes = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      for (const byte of value) {
        if (prefix.length === 2) break;
        prefix.push(byte);
      }
      hash.update(value);
      bytes += value.length;
      if (bytes > 2 * 1024 * 1024 * 1024)
        throw new AppError('raw_limit', 'Raw report exceeds the supported 2 GiB limit.', 422);
      for (let offset = 0; offset < value.length;) {
        const n = Math.min(PART - used, value.length - offset);
        buffer.set(value.subarray(offset, offset + n), used);
        used += n;
        offset += n;
        if (used === PART) {
          parts.push(await upload.uploadPart(parts.length + 1, buffer));
          buffer = new Uint8Array(PART);
          used = 0;
        }
      }
    }
    if (used || parts.length === 0)
      parts.push(await upload.uploadPart(parts.length + 1, buffer.subarray(0, used)));
    await upload.complete(parts);
    const manifest: RawManifest = {
      version: 1,
      ...meta,
      sourceId,
      rawKey,
      bytes,
      checksum: hash.digest('hex'),
      compression: prefix[0] === 0x1f && prefix[1] === 0x8b ? 'gzip' : 'none',
    };
    await env.RAW.put(manifestKey, JSON.stringify(manifest), {
      httpMetadata: { contentType: 'application/json' },
    });
    return manifestKey;
  } catch (error) {
    await upload.abort().catch(() => {});
    throw error;
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
export async function readManifest<T>(bucket: BlobStore, key: string): Promise<T> {
  const obj = await bucket.get(key);
  if (!obj) throw new AppError('missing_archive', 'Saved report file was not found.', 404);
  if (obj.size > 8 * 1024 * 1024)
    throw new AppError('manifest_too_large', 'Saved report manifest exceeds 8 MiB.', 422);
  return obj.json<T>();
}
