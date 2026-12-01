import { createReadStream } from 'node:fs';
import { mkdir, readFile, readdir, rename, rm, stat, writeFile, open } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { Readable } from 'node:stream';
import { randomUUID } from 'node:crypto';
import type {
  BlobHead,
  BlobList,
  BlobObject,
  BlobPutOptions,
  BlobStore,
  MultipartUpload,
  UploadedPart,
} from '../types';
import { AppError } from '../../errors';

// BlobStore on a local folder. Keys are the same as in R2 (raw/<account>/<job>/...). Every write
// goes to a temp file first and is renamed into place, so a crash never leaves half a file.
const TMP = '.tmp';
function checkKey(key: string) {
  if (
    typeof key !== 'string' ||
    !key ||
    key.length > 1024 ||
    key.startsWith('/') ||
    key.includes('\\') ||
    key.includes('\0') ||
    key.split('/').some((p) => p === '' || p === '.' || p === '..') ||
    key === TMP ||
    key.startsWith(TMP + '/')
  )
    throw new AppError('invalid_key', 'That storage key is not allowed.', 400);
  return key;
}
const bytesOf = async (
  value: string | ArrayBuffer | ArrayBufferView | ReadableStream,
): Promise<Uint8Array> => {
  if (typeof value === 'string') return new TextEncoder().encode(value);
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value))
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  return new Uint8Array(await new Response(value).arrayBuffer());
};

export class FolderBlobs implements BlobStore {
  constructor(readonly root: string) {}
  private path(key: string) {
    return join(this.root, ...checkKey(key).split('/'));
  }
  private async tmp() {
    const dir = join(this.root, TMP);
    await mkdir(dir, { recursive: true });
    return join(dir, randomUUID());
  }
  private async place(tmp: string, key: string) {
    const target = this.path(key);
    await mkdir(dirname(target), { recursive: true });
    await rename(tmp, target);
  }
  async head(key: string): Promise<BlobHead | null> {
    try {
      const s = await stat(this.path(key));
      return s.isFile() ? { key, size: s.size, uploaded: s.mtime } : null;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  }
  async get(key: string): Promise<BlobObject | null> {
    const head = await this.head(key);
    if (!head) return null;
    const file = this.path(key);
    let used = false;
    const once = () => {
      if (used) throw new TypeError('Body has already been used.');
      used = true;
    };
    return {
      ...head,
      get body() {
        once();
        return Readable.toWeb(createReadStream(file)) as ReadableStream;
      },
      text: async () => (once(), readFile(file, 'utf8')),
      json: async <T>() => (once(), JSON.parse(await readFile(file, 'utf8')) as T),
      arrayBuffer: async () => {
        once();
        const b = await readFile(file);
        return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
      },
    };
  }
  async put(
    key: string,
    value: string | ArrayBuffer | ArrayBufferView | ReadableStream,
    _options?: BlobPutOptions,
  ) {
    checkKey(key);
    const tmp = await this.tmp();
    try {
      await writeFile(tmp, await bytesOf(value));
      await this.place(tmp, key);
    } catch (error) {
      await rm(tmp, { force: true });
      throw error;
    }
    return { key };
  }
  async list(
    options: { prefix?: string; cursor?: string; limit?: number } = {},
  ): Promise<BlobList> {
    const prefix = options.prefix ?? '',
      limit = Math.min(Math.max(options.limit ?? 1000, 1), 1000);
    // Walk only the folder the prefix names, not the whole store.
    const base = prefix.includes('/') ? prefix.slice(0, prefix.lastIndexOf('/')) : '';
    if (base) checkKey(base);
    const keys: string[] = [];
    const walk = async (dir: string) => {
      let entries;
      try {
        entries = await readdir(dir, { withFileTypes: true });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
        throw error;
      }
      for (const e of entries) {
        const full = join(dir, e.name),
          key = relative(this.root, full).split(sep).join('/');
        if (key === TMP) continue;
        if (e.isDirectory()) await walk(full);
        else if (key.startsWith(prefix)) keys.push(key);
      }
    };
    await walk(base ? join(this.root, ...base.split('/')) : this.root);
    keys.sort();
    const after = options.cursor ? keys.filter((k) => k > options.cursor!) : keys;
    const page = after.slice(0, limit);
    const objects = await Promise.all(page.map(async (k) => (await this.head(k))!));
    const truncated = after.length > limit;
    return { objects, truncated, cursor: truncated ? page[page.length - 1] : undefined };
  }
  async createMultipartUpload(key: string, _options?: BlobPutOptions): Promise<MultipartUpload> {
    checkKey(key);
    const dir = await this.tmp();
    await mkdir(dir, { recursive: true });
    return {
      uploadPart: async (partNumber: number, value: ArrayBuffer | ArrayBufferView) => {
        await writeFile(join(dir, String(partNumber)), await bytesOf(value));
        return { partNumber, etag: String(partNumber) } satisfies UploadedPart;
      },
      complete: async (parts: UploadedPart[]) => {
        const out = dir + '.joined',
          handle = await open(out, 'w');
        try {
          for (const p of [...parts].sort((a, b) => a.partNumber - b.partNumber))
            await handle.write(await readFile(join(dir, String(p.partNumber))));
        } finally {
          await handle.close();
        }
        await this.place(out, key);
        await rm(dir, { recursive: true, force: true });
        return { key };
      },
      abort: async () => {
        await rm(dir, { recursive: true, force: true });
        await rm(dir + '.joined', { force: true });
      },
    };
  }
}
