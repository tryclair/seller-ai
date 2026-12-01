import { sellerJob } from './factory';
import { c } from '../types';
import { fields } from './fields';
export default sellerJob('sp_listings', {
  lookbackDays: 0,
  columns: {
    ...fields('seller_sku listing_id item_name item_description asin1 status fulfillment_channel'),
    price: c('numeric', 'price'),
    quantity: c('bigint', 'quantity'),
  },
  key: ['seller_sku'],
  reportType: 'GET_MERCHANT_LISTINGS_ALL_DATA',
  partitionKind: 'snapshot',
  write: 'snapshot',
  dependencies: [],
});
