import { useSyncExternalStore } from 'react';
// Hash routes keep working links like #/data?account=… from earlier versions of the page.
const subscribe = (fn: () => void) => {
  window.addEventListener('hashchange', fn);
  return () => window.removeEventListener('hashchange', fn);
};
export function useRoute() {
  const hash = useSyncExternalStore(subscribe, () => location.hash);
  const [path, query = ''] = hash.replace(/^#\/?/, '').split('?');
  return { name: path || 'accounts', params: new URLSearchParams(query) };
}
export const go = (hash: string) => {
  location.hash = hash;
};
export const href = (name: string, params: Record<string, string | undefined> = {}) => {
  const q = new URLSearchParams(
    Object.entries(params).filter((e): e is [string, string] => !!e[1]),
  ).toString();
  return `#/${name}${q ? '?' + q : ''}`;
};
