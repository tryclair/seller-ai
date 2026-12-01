export const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
export const fmtTime = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '–';
export const fmtDay = (iso?: string | null) =>
  iso
    ? new Date(iso + (iso.length === 10 ? 'T00:00:00' : '')).toLocaleDateString([], {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      })
    : '–';
export const fmtShortDay = (iso: string) =>
  new Date(iso + 'T00:00:00').toLocaleDateString([], { day: 'numeric', month: 'short' });
export function fmtWhen(iso?: string | null) {
  if (!iso) return '–';
  const d = new Date(iso),
    today = new Date(),
    tomorrow = new Date(Date.now() + 86400000);
  if (d.toDateString() === today.toDateString()) return 'Today, ' + fmtTime(iso);
  if (d.toDateString() === tomorrow.toDateString())
    return 'Tonight' + (d.getHours() < 6 ? ', ' : ' ') + fmtTime(iso);
  return (
    d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' }) +
    ', ' +
    fmtTime(iso)
  );
}
export const when = (iso?: string | null) =>
  iso ? `${fmtDay(iso.slice(0, 10))}, ${fmtTime(iso)}` : '–';
export function money(value: number, currency: string, compact = true) {
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency,
      notation: compact ? 'compact' : 'standard',
      maximumFractionDigits: compact ? 1 : 0,
    }).format(value);
  } catch {
    return `${currency} ${Math.round(value).toLocaleString()}`;
  }
}
export const COUNTRY_NAMES: Record<string, string> = {
  IN: 'India',
  US: 'United States',
  UK: 'United Kingdom',
  DE: 'Germany',
  FR: 'France',
  IT: 'Italy',
  ES: 'Spain',
  NL: 'Netherlands',
  SE: 'Sweden',
  PL: 'Poland',
  BE: 'Belgium',
  AE: 'United Arab Emirates',
  SA: 'Saudi Arabia',
  TR: 'Turkey',
  EG: 'Egypt',
  CA: 'Canada',
  MX: 'Mexico',
  BR: 'Brazil',
  JP: 'Japan',
  AU: 'Australia',
  SG: 'Singapore',
};
// Regional indicator letters render as a flag emoji; the UK's ISO code is GB.
export const flag = (country: string) =>
  (country === 'UK' ? 'GB' : country)
    .toUpperCase()
    .replace(/./g, (c) => String.fromCodePoint(127397 + c.charCodeAt(0)));
