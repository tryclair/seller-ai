import type { IntegrationDef } from './types';
export const junglescout: IntegrationDef = {
  id: 'junglescout',
  name: 'Jungle Scout',
  logo: 'junglescout.svg',
  blurb: 'Keyword search volumes and monthly sales estimates.',
  open: { label: 'Open Jungle Scout', url: 'https://app.junglescout.com/' },
  steps: [
    'Sign in, open **Developer** and click **Generate Key**.',
    'Name it **Sellerinfra**, then copy the key it shows.',
  ],
  fields: [
    { name: 'key', label: 'API key', secret: true },
    { name: 'keyName', label: 'Key name', secret: false, default: 'Sellerinfra' },
  ],
  done: 'Claude can now look up keyword volumes and sales estimates.',
  syncs: false,
  api: {
    base: 'https://developer.junglescout.com',
    docs: 'https://developer.junglescout.com/api',
    auth: (secret) => ({
      headers: {
        authorization: `${secret.keyName}:${secret.key}`,
        'x-api-type': 'junglescout',
        accept: 'application/vnd.junglescout.v1+json',
        'content-type': 'application/vnd.api+json',
      },
    }),
    allow: [
      {
        method: 'POST',
        path: /^\/api\/keywords\/keywords_by_asin_query$/,
        note: 'Keywords an ASIN ranks for. Query: marketplace (us, uk, de, …). JSON:API body with asins.',
      },
      {
        method: 'POST',
        path: /^\/api\/keywords\/keywords_by_keyword_query$/,
        note: 'Related keywords with volumes. Query: marketplace. JSON:API body with search_terms.',
      },
      {
        method: 'GET',
        path: /^\/api\/keywords\/historical_search_volume$/,
        note: 'Weekly search volume for one keyword: marketplace, keyword, start_date, end_date.',
      },
      {
        method: 'GET',
        path: /^\/api\/sales_estimates_query$/,
        note: 'Daily sales estimates for one ASIN: marketplace, asin, start_date, end_date.',
      },
      {
        method: 'GET',
        path: /^\/api\/product_database_query$/,
        note: 'Product database search with filters.',
      },
      {
        method: 'GET',
        path: /^\/api\/share_of_voice$/,
        note: 'Brand share of voice for a keyword: marketplace, keyword.',
      },
    ],
    notes:
      'Calls count against the user’s Jungle Scout API plan. Request bodies use JSON:API: {"data":{"type":"…","attributes":{…}}}. Read the docs page for each endpoint’s exact fields before the first call.',
  },
};
