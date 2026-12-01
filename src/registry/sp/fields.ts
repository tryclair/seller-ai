import { c } from '../types';
import type { Column } from '../../types';
export const common = {
  currency: c('text', 'currency', 'currencyCode'),
  report_date: c('date', 'report_date'),
};
export const period = {
  period_start: c('date', 'period_start'),
  period_end: c('date', 'period_end'),
  report_period: c('text', 'report_period'),
};
export function fields(list: string, type: Column['type'] = 'text') {
  return Object.fromEntries(list.split(' ').map((k) => [k, c(type, k)]));
}
export const orders: Record<string, Column> = {
  ...fields(
    'amazon_order_id order_item_id merchant_order_id sku asin product_name order_status item_status sales_channel fulfillment_channel currency',
  ),
  purchase_date: c('timestamptz', 'purchase_date'),
  report_date: c('date', 'report_date'),
  ...fields('quantity', 'bigint'),
  ...fields(
    'item_price item_tax shipping_price shipping_tax gift_wrap_price gift_wrap_tax item_promotion_discount ship_promotion_discount',
    'numeric',
  ),
};
export const returns = {
  ...fields('order_id order_item_id asin merchant_sku return_event_id'),
  report_date: c('date', 'return_date', 'return_request_date'),
  return_date: c('timestamptz', 'return_date', 'return_request_date'),
  return_quantity: c('bigint', 'return_quantity', 'quantity'),
  refunded_amount: c('numeric', 'refunded_amount'),
  reason: c('text', 'reason'),
};
export const settlements = {
  ...fields('settlement_id order_id sku amount_type amount_description currency transaction_type'),
  source_line: c('bigint', 'source_line'),
  amount: c('numeric', 'amount'),
  report_date: c('date', 'posted_date', 'posted_date_time'),
  posted_date_time: c('text', 'posted_date_time', 'posted_date'),
};
export const sales = {
  ...common,
  ...fields('parent_asin child_asin'),
  ...fields(
    'units_ordered total_order_items sessions page_views browser_sessions mobile_app_sessions',
    'bigint',
  ),
  ...fields('ordered_product_sales_amount buy_box_percentage unit_session_percentage', 'numeric'),
};

orders.sku!.required = true;
orders.asin!.required = true;
orders.quantity!.required = true;
