// The setup page talks only to /ui/api on its own origin, with the session cookie.
export class SignedOut extends Error {}
export const SIGNED_OUT = 'sellerinfra:signed-out';

export async function api<T = unknown>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch('/ui/api' + path, {
    ...options,
    headers: { 'content-type': 'application/json', 'x-sellerinfra': '1', ...options.headers },
    credentials: 'same-origin',
  });
  if (response.status === 401) {
    // The app listens for this and shows the sign-in screen, whichever request noticed it.
    window.dispatchEvent(new Event(SIGNED_OUT));
    throw new SignedOut('Signed out');
  }
  const data = response.status === 204 ? {} : await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error?.message || 'Something went wrong. Try again.');
  return data as T;
}
export const post = <T = unknown>(path: string, body?: unknown) =>
  api<T>(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) });

export type State =
  'ok' | 'running' | 'queued' | 'retrying' | 'waiting' | 'attention' | 'off' | 'syncing';
export type ConnectMode = 'own' | 'license' | null;
export interface Me {
  connect: boolean;
  modes: { ads: ConnectMode; seller: ConnectMode; vendor: ConnectMode };
  ownApp: boolean;
  host: 'cloudflare' | 'node';
  countries: string[];
  access: boolean;
}
export interface Settings {
  license: { source: 'page' | 'install'; hint: string; updatedAt: string | null } | null;
  brokerUrl: string | null;
  ownApp: boolean;
  adsApp: { clientId: string; secretHint: string } | null;
  spApp: { clientId: string; secretHint: string; appId: string; draft: boolean } | null;
  callbackUrl: string;
  mcpUrl: string;
}
export type Team =
  | { on: true; emails: string[]; teamDomain: string }
  | { on: false; keyPage: string; signupPage: string };
export interface Account {
  id: string;
  name: string;
  businessKey: string;
  kind: 'ads' | 'seller' | 'vendor';
  type: string;
  country: string;
  currency: string;
  status: 'ok' | 'syncing' | 'attention';
  label: string;
}
export interface Trend {
  currency: string;
  metric: 'ads' | 'sales';
  points: { date: string; spend: number; sales: number }[];
}
export interface Report {
  accountId: string;
  job: string;
  name: string;
  source: string;
  state: State;
  label: string;
  days: number;
  first: string | null;
  rows: number;
  through: string | null;
  nextRun: string | null;
  lastSuccess: string | null;
}
export interface MemoryFiles {
  profile: boolean;
  account: boolean;
  days: string[];
}
export interface Integration {
  id: string;
  name: string;
  blurb: string;
  logo?: string;
  color?: string;
  connected: boolean;
  fromInstall?: boolean;
  hint?: string;
  syncs?: boolean;
  done: string;
  open: { url: string; label: string };
  steps: string[];
  fields: { name: string; label: string; secret?: boolean; default?: string }[];
}
export type ChangeStatus =
  'proposed' | 'applying' | 'applied' | 'partly_applied' | 'failed' | 'discarded';
export interface ChangeSet {
  id: string;
  title: string;
  status: ChangeStatus;
  accountName?: string;
  counts: { total: number; done: number; failed: number; skipped: number; discarded?: number };
  preview: string[];
  createdAt: string;
  appliedAt?: string | null;
  decidedAt?: string | null;
}
export interface ChangeDetail extends ChangeSet {
  reason: string;
  undoOf?: string | null;
  items: {
    label: string;
    undoable: boolean;
    result?: { ok: boolean; skipped?: boolean; discarded?: boolean; message?: string } | null;
  }[];
}
export interface ChangeSettings {
  maxBidChangePct: number;
  maxBudgetIncreasePct: number;
  maxPriceChangePct: number;
  maxItems: number;
  chatApproval: boolean;
}
export interface AdTotals {
  impressions: number;
  clicks: number;
  spend: number;
  sales: number;
  orders: number;
}
export interface Paged<R> {
  rows: R[];
  total: number;
  page: number;
  pageSize: number;
  sort: string;
  dir: 'asc' | 'desc';
}
export interface ProductRow extends AdTotals {
  asin: string;
  title: string | null;
  bsr: number | null;
  node: string | null;
  nodeId: string | null;
  price: number | null;
  rating: number | null;
  reviews: number | null;
  buyBox: 'you' | 'amazon' | 'other' | 'none' | null;
  buyBoxSeller: string | null;
}
export interface ProductList extends Paged<ProductRow> {
  window: { from: string; to: string; currency: string } | null;
}

// Studio: products from the Seller Central catalog and generated image options.
export interface StudioType {
  id: string;
  group: string;
  name: string;
  why: string;
  wide?: boolean;
  rules?: string[];
  callouts?: boolean;
}
export interface StudioSetup {
  accounts: { id: string; name: string; country: string }[];
  providers: { id: string; name: string }[];
  types: StudioType[];
}
export interface StudioProducts {
  page: number;
  pageSize: number;
  total: number;
  catalogSynced: boolean;
  products: {
    parent: string;
    asin: string;
    title: string | null;
    brand: string | null;
    mainImage: string | null;
    imageCount: number;
    variations: number;
    units30: number;
    matched: string | null;
  }[];
}
export interface StudioOption {
  n: number;
  status: 'pending' | 'running' | 'done' | 'failed';
  message: string | null;
  saved: boolean;
  url: string | null;
}
export interface StudioRun {
  id: string;
  asin: string;
  type: string;
  typeName: string;
  provider: string;
  notes: string | null;
  sourceImage: string;
  createdAt: string;
  options: StudioOption[];
}
export interface StudioProduct {
  parent: string;
  variations: {
    asin: string;
    title: string | null;
    brand: string | null;
    label: string;
    images: { variant: string; link: string; width?: number; height?: number }[];
    units30: number;
    callouts: string[];
  }[];
  runs: StudioRun[];
}
