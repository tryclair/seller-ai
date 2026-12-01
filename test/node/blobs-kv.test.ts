import { describe, it, expect } from 'vitest';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FolderBlobs } from '../../src/platform/node/blobs';
import { TableKV } from '../../src/platform/node/kv';
import { NodeSql } from '../../src/platform/node/sql';
import { migrate } from '../../src/platform/node/migrate';

const store = () => new FolderBlobs(mkdtempSync(join(tmpdir(), 'blobs-')));
describe('Folder blob store', () => {
  it('round trips strings, bytes and streams', async () => {
    const b = store();
    await b.put('a/one.json', '{"x":1}');
    await b.put('a/two.bin', new Uint8Array([1, 2, 3]));
    await b.put('a/three.txt', new Response('streamed').body!);
    expect(await (await b.get('a/one.json'))!.json()).toEqual({ x: 1 });
    expect(new Uint8Array(await (await b.get('a/two.bin'))!.arrayBuffer())).toEqual(
      new Uint8Array([1, 2, 3]),
    );
    expect(await new Response((await b.get('a/three.txt'))!.body).text()).toBe('streamed');
    expect((await b.head('a/two.bin'))!.size).toBe(3);
    expect(await b.get('missing')).toBeNull();
    expect(await b.head('missing')).toBeNull();
  });
  it('refuses keys that leave the folder', async () => {
    const b = store();
    for (const key of ['../x', 'a/../../x', '/etc/passwd', 'a//b', '.tmp/x', 'a\\b'])
      await expect(b.put(key, 'x')).rejects.toMatchObject({ code: 'invalid_key' });
  });
  it('lists by prefix in pages', async () => {
    const b = store();
    for (let i = 0; i < 2500; i++) await b.put(`log/k${String(i).padStart(4, '0')}`, 'x');
    await b.put('other/k', 'x');
    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await b.list({ prefix: 'log/', cursor, limit: 1000 });
      seen.push(...page.objects.map((o) => o.key));
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
    expect(seen).toHaveLength(2500);
    expect(new Set(seen).size).toBe(2500);
  });
  it('joins a multipart upload byte for byte and leaves nothing on abort', async () => {
    const b = store();
    const parts = [new Uint8Array(5).fill(1), new Uint8Array(5).fill(2), new Uint8Array(3).fill(3)];
    const up = await b.createMultipartUpload('raw/x/body');
    const done = [];
    for (let i = 0; i < parts.length; i++) done.push(await up.uploadPart(i + 1, parts[i]!));
    await up.complete(done.reverse());
    expect(new Uint8Array(await (await b.get('raw/x/body'))!.arrayBuffer())).toEqual(
      new Uint8Array([1, 1, 1, 1, 1, 2, 2, 2, 2, 2, 3, 3, 3]),
    );
    const aborted = await b.createMultipartUpload('raw/y/body');
    await aborted.uploadPart(1, parts[0]!);
    await aborted.abort();
    expect(await b.head('raw/y/body')).toBeNull();
    expect(readdirSync(join(b.root, '.tmp'))).toEqual([]);
  });
});
describe('Table key-value store', () => {
  it('expires keys, deletes, and lists for the OAuth library', async () => {
    const db = new NodeSql(':memory:');
    await migrate(db, 'migrations');
    let now = 1_000_000_000_000;
    const kv = new TableKV(db, 'TOKENS', () => now);
    await kv.put('access:a', JSON.stringify({ t: 1 }), { expirationTtl: 60 });
    await kv.put('access:b', 'plain');
    expect(await kv.get<{ t: number }>('access:a', 'json')).toEqual({ t: 1 });
    expect(await kv.get('access:b')).toBe('plain');
    expect(await kv.get<{ t: number }>('access:a', { type: 'json' })).toEqual({ t: 1 });
    expect((await kv.list({ prefix: 'access:' })).keys.map((k) => k.name)).toEqual([
      'access:a',
      'access:b',
    ]);
    now += 61_000;
    expect(await kv.get('access:a')).toBeNull();
    await kv.sweep();
    await kv.delete('access:b');
    expect((await kv.list()).keys).toEqual([]);
    // Namespaces do not see each other.
    await new TableKV(db, 'OAUTH_KV').put('x', 'y');
    expect(await kv.get('x')).toBeNull();
  });
});
