import type { Assets, BlobStore, KeyValue, RunQueue, SqlDatabase } from './platform/types';
export type AccountKind = 'ads' | 'seller' | 'vendor';
export type Row = Record<string, unknown>;
export type ColumnType =
  'text' | 'numeric' | 'bigint' | 'date' | 'timestamptz' | 'jsonb' | 'boolean';
export interface Column {
  type: ColumnType;
  source?: string[];
  required?: boolean;
}
export interface Account {
  id: string;
  kind: AccountKind;
  amazon_id: string;
  marketplace_id: string;
  country_code: string;
  region: 'NA' | 'EU' | 'FE';
  business_key: string;
  currency_code: string;
  source_timezone: string;
  name: string | null;
  status: 'active' | 'paused' | 'needs_reauth';
  credentials_version: number;
  lwa_client_id: string | null;
}
export interface Window {
  start: string;
  end: string;
}
export interface Plan {
  version: 1;
  jobVersion: number;
  mode: 'sync' | 'refresh' | 'replay';
  window: Window;
  asOf: string;
  timezone: string;
  generation: string;
  target: string;
  partitionKind: 'day' | 'week' | 'snapshot' | 'entity' | 'settlement';
  replayManifest?: string;
  inputsKey?: string;
  rebuildSchema?: string;
  refreshCycle?: boolean;
}
export interface Part {
  id: string;
  request?: Row;
  reportId?: string;
  documentId?: string;
  options?: Record<string, string>;
  asins?: string[];
  distributorView?: string;
}
export interface ReportJob {
  name: string;
  version: number;
  accountKind: AccountKind;
  provider: 'ads' | 'sp' | 'keepa';
  acquisition: 'report' | 'pregenerated' | 'direct';
  schedule: 'daily' | 'weekly';
  partitionKind: Plan['partitionKind'];
  lookbackDays: number;
  windowDays: number;
  lagDays: number;
  refreshDays: number;
  write: 'window' | 'snapshot' | 'merge';
  columns: Record<string, Column>;
  key: string[];
  dateColumn?: string;
  reportType?: string;
  adProduct?: string;
  groupBy?: string[];
  requestColumns?: string[];
  jsonPaths?: string[];
  format: 'json' | 'tsv';
  dependencies: string[];
  description: string;
  blockedReason?: string;
  options?: Record<string, string>;
  /** Send the window as exact account-local times. Only for reports that filter by the exact
   *  time of each event (orders, returns). Every other report gets plain UTC calendar dates. */
  exactTimes?: boolean;
  /** Returns null for a source row that is only checked, never stored. */
  map(raw: Row, account: Account, plan: Plan, part: Part, ordinal: number): Row | null;
}
export interface Run {
  id: string;
  account_id: string;
  job: string;
  plan: Plan;
  root_run_id: string;
  claim_version: number;
  status: string;
  attempt_number: number;
}
export interface Counts {
  superseded?: number;
  seen: number;
  inserted: number;
  updated: number;
  deleted: number;
  unchanged: number;
}
export interface RawManifest {
  version: 1;
  sourceId: string;
  accountId: string;
  job: string;
  plan: Plan;
  part: Part;
  rawKey: string;
  compression: 'gzip' | 'none';
  format: 'json' | 'tsv';
  capturedAt: string;
  bytes: number;
  checksum: string;
}
export interface ChunkManifest {
  version: 1;
  sourceId: string;
  chunks: string[];
  rows: number;
  rawManifestKey: string;
}
export interface Env {
  DB: SqlDatabase;
  RAW: BlobStore;
  ASSETS: Assets;
  TOKENS: KeyValue;
  OAUTH_KV: KeyValue;
  REPORT_RUN: RunQueue;
  ADMIN_API_KEY: string;
  TOKEN_ENC_KEY: string;
  LWA_CLIENT_ID?: string;
  LWA_CLIENT_SECRET?: string;
  CLAIR_API_URL?: string;
  SELLERINFRA_LICENSE?: string;
  MCP_ACCESS_KEY: string;
  KEEPA_API_KEY?: string;
  MAX_ACTIVE_RUNS?: string;
  MAX_ACCOUNT_RUNS?: string;
  MAX_DECODE_BYTES?: string;
  MAX_DECODE_MS?: string;
  ALERT_WEBHOOK_URL?: string;
  PUBLIC_URL?: string;
  // Lets the owner sign in to the setup page with a password instead of a one-time link.
  OWNER_PASSWORD?: string;
  // Set by the Node host. Cloudflare installs leave it unset.
  HOST?: 'node';
}
