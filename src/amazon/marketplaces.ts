import { AppError } from '../errors';
const data: Record<string, [string, 'NA' | 'EU' | 'FE', string, string, number]> = {
  US: ['ATVPDKIKX0DER', 'NA', 'USD', 'America/Los_Angeles', 1],
  CA: ['A2EUQ1WTGCTBG2', 'NA', 'CAD', 'America/Los_Angeles', 6],
  MX: ['A1AM78C64UM0Y8', 'NA', 'MXN', 'America/Mexico_City', 11],
  BR: ['A2Q3Y263D00KWC', 'NA', 'BRL', 'America/Sao_Paulo', 12],
  UK: ['A1F83G8C2ARO7P', 'EU', 'GBP', 'Europe/London', 2],
  GB: ['A1F83G8C2ARO7P', 'EU', 'GBP', 'Europe/London', 2],
  DE: ['A1PA6795UKMFR9', 'EU', 'EUR', 'Europe/Berlin', 3],
  FR: ['A13V1IB3VIYZZH', 'EU', 'EUR', 'Europe/Paris', 4],
  IT: ['APJ6JRA9NG5V4', 'EU', 'EUR', 'Europe/Rome', 8],
  ES: ['A1RKKUPIHCS9HS', 'EU', 'EUR', 'Europe/Madrid', 9],
  NL: ['A1805IZSGTT6HS', 'EU', 'EUR', 'Europe/Amsterdam', 14],
  SE: ['A2NODRKZP88ZB9', 'EU', 'SEK', 'Europe/Stockholm', 0],
  PL: ['A1C3SOZRARQ6R3', 'EU', 'PLN', 'Europe/Warsaw', 0],
  BE: ['AMEN7PMS3EDWL', 'EU', 'EUR', 'Europe/Brussels', 0],
  IN: ['A21TJRUUN4KGV', 'EU', 'INR', 'Asia/Kolkata', 10],
  AE: ['A2VIGQ35RCS4UG', 'EU', 'AED', 'Asia/Dubai', 0],
  SA: ['A17E79C6D8DWNP', 'EU', 'SAR', 'Asia/Riyadh', 0],
  TR: ['A33AVAJ2PDY3EV', 'EU', 'TRY', 'Europe/Istanbul', 0],
  EG: ['ARBP9OOSHTCHU', 'EU', 'EGP', 'Africa/Cairo', 0],
  JP: ['A1VC38T7YXB528', 'FE', 'JPY', 'Asia/Tokyo', 5],
  AU: ['A39IBJ37TRP1C6', 'FE', 'AUD', 'Australia/Sydney', 13],
  SG: ['A19VAU5U5O7RUS', 'FE', 'SGD', 'Asia/Singapore', 0],
};
export function marketplace(country: string) {
  const value = data[country.toUpperCase()];
  if (!value) throw new AppError('unsupported_country', 'Unsupported marketplace country.');
  const [id, region, currency, timezone, keepaDomain] = value;
  return { id, region, currency, timezone, keepaDomain };
}
export const adsHost = (region: string) =>
  ({
    NA: 'https://advertising-api.amazon.com',
    EU: 'https://advertising-api-eu.amazon.com',
    FE: 'https://advertising-api-fe.amazon.com',
  })[region] ?? '';
export const spHost = (region: string) =>
  ({
    NA: 'https://sellingpartnerapi-na.amazon.com',
    EU: 'https://sellingpartnerapi-eu.amazon.com',
    FE: 'https://sellingpartnerapi-fe.amazon.com',
  })[region] ?? '';
