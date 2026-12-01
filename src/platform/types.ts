// The services the engine needs from its host, cut down to the calls the code makes.
// Cloudflare's bindings (D1, R2, KV, Workflows) fit these as they are. src/platform/node has the
// Node versions. Domain code imports these types, never a host's own types.
//
// Calls in use (grep for env.DB, env.RAW, env.TOKENS, env.OAUTH_KV, env.REPORT_RUN, step.):
//   SQL      prepare, bind, all, first, run, raw({ columnNames: true }), batch
//   Blobs    get, head, put (string | bytes, httpMetadata), list (prefix, cursor, limit),
//            createMultipartUpload -> uploadPart, complete, abort
//   KV       get (text or json), put (expirationTtl), delete, list (prefix, cursor, limit)
//   Runs     create({ id, params }), get(id).status()
//   Steps    do(name, options, fn), sleep(name, duration)

export interface SqlResult<T = Record<string, unknown>> {
  results: T[];
  success: boolean;
  meta: { changes: number; last_row_id?: number; [key: string]: unknown };
}
export interface SqlStatement {
  bind(...values: unknown[]): SqlStatement;
  all<T = Record<string, unknown>>(): Promise<SqlResult<T>>;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  run<T = Record<string, unknown>>(): Promise<SqlResult<T>>;
  raw<T = unknown[]>(options: { columnNames: true }): Promise<[string[], ...T[]]>;
}
export interface SqlDatabase {
  prepare(sql: string): SqlStatement;
  // Runs every statement in one transaction. Any failure rolls all of them back.
  batch<T = Record<string, unknown>>(statements: SqlStatement[]): Promise<SqlResult<T>[]>;
}

export interface BlobHttpMetadata {
  contentType?: string;
}
export interface BlobPutOptions {
  httpMetadata?: BlobHttpMetadata | Headers;
}
export interface BlobHead {
  key: string;
  size: number;
  uploaded: Date;
  httpMetadata?: BlobHttpMetadata;
}
export interface BlobObject extends BlobHead {
  body: ReadableStream;
  text(): Promise<string>;
  json<T>(): Promise<T>;
  arrayBuffer(): Promise<ArrayBuffer>;
}
export interface BlobList {
  objects: BlobHead[];
  truncated: boolean;
  cursor?: string;
}
export interface UploadedPart {
  partNumber: number;
  etag: string;
}
export interface MultipartUpload {
  uploadPart(partNumber: number, value: ArrayBuffer | ArrayBufferView): Promise<UploadedPart>;
  complete(parts: UploadedPart[]): Promise<unknown>;
  abort(): Promise<void>;
}
export interface BlobStore {
  get(key: string): Promise<BlobObject | null>;
  head(key: string): Promise<BlobHead | null>;
  put(
    key: string,
    value: string | ArrayBuffer | ArrayBufferView | ReadableStream,
    options?: BlobPutOptions,
  ): Promise<unknown>;
  list(options?: { prefix?: string; cursor?: string; limit?: number }): Promise<BlobList>;
  createMultipartUpload(key: string, options?: BlobPutOptions): Promise<MultipartUpload>;
}

export interface KeyValue {
  get(key: string): Promise<string | null>;
  get(key: string, type: 'text'): Promise<string | null>;
  get<T>(key: string, type: 'json'): Promise<T | null>;
  get<T>(key: string, options: { type: 'json' }): Promise<T | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
  list(options?: { prefix?: string; cursor?: string; limit?: number }): Promise<{
    keys: { name: string; expiration?: number }[];
    list_complete: boolean;
    cursor?: string;
  }>;
}

// Workflows' status names. reconcile() reads them on both hosts.
export type RunStatus =
  | 'queued'
  | 'running'
  | 'paused'
  | 'errored'
  | 'terminated'
  | 'complete'
  | 'waiting'
  | 'waitingForPause'
  | 'rollingBack'
  | 'unknown';
export interface RunHandle {
  id: string;
  status(): Promise<{ status: RunStatus; error?: unknown; output?: unknown }>;
}
export interface RunQueue {
  create(options: { id: string; params: { runId: string } }): Promise<RunHandle>;
  get(id: string): Promise<RunHandle>;
}

export type Duration = string | number;
export interface StepOptions {
  retries?: { limit: number; delay: Duration; backoff?: 'constant' | 'linear' | 'exponential' };
  timeout?: Duration;
}
export interface Steps {
  do<T>(name: string, options: StepOptions, fn: () => Promise<T>): Promise<T>;
  sleep(name: string, duration: Duration): Promise<void>;
}

// Static files for the setup page.
export interface Assets {
  fetch(input: Request | URL | string): Promise<Response>;
}

// Lets a request handler finish work after it answers.
export interface Background {
  waitUntil(promise: Promise<unknown>): void;
}
