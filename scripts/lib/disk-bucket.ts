import { mkdir, readFile, writeFile, stat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
export class DiskBucket {
  constructor(readonly root: string) {}
  path(key: string) {
    const root = resolve(this.root),
      path = resolve(root, key);
    if (!path.startsWith(root + sep)) throw new Error('Invalid archive path.');
    return path;
  }
  async put(key: string, value: string | Uint8Array) {
    const path = this.path(key);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, value);
    return {};
  }
  async head(key: string) {
    try {
      return { size: (await stat(this.path(key))).size };
    } catch {
      return null;
    }
  }
  async get(key: string) {
    const path = this.path(key),
      entry = await this.head(key);
    if (!entry) return null;
    return {
      size: entry.size,
      body: Readable.toWeb(createReadStream(path)) as ReadableStream<Uint8Array>,
      text: () => readFile(path, 'utf8'),
      json: async <T>() => JSON.parse(await readFile(path, 'utf8')) as T,
    };
  }
}
