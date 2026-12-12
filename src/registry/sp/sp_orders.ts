import { sellerJob } from './factory';
import { orders } from './fields';
import { mapOrders } from './mappers';
export default sellerJob('sp_orders', {
  columns: orders,
  key: ['amazon_order_id', 'order_item_id'],
  lookbackDays: 729,
  mapper: mapOrders,
  exactTimes: true,
  reportType: 'GET_FLAT_FILE_ALL_ORDERS_DATA_BY_ORDER_DATE_GENERAL',
});
