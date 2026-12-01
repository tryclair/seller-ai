import { beforeEach, describe, it, expect } from 'vitest';
import { env as bindings } from 'cloudflare:test';
import { fakeEnv, resetDB, insertAccount, sampleAccount } from '../helpers';
import { all, one, run } from '../../src/db/client';
import { buildMarts } from '../../src/marts/run';
import { getJob } from '../../src/registry';
import { ident } from '../../src/util';
import type { Row } from '../../src/types';
describe('P&L source accounting', () => {
  const env = fakeEnv(bindings.DB);
  beforeEach(async () => {
    await resetDB(env);
    await insertAccount(env, sampleAccount.id, 'seller');
  });
  async function raw(jobName: string, row: Row) {
    const job = getJob(jobName),
      values = {
        account_id: sampleAccount.id,
        ...row,
        _row_hash: crypto.randomUUID(),
        _loaded_at: '2026-10-03',
        _partition_key: '2026-10-01',
        _source_generation: 1,
      },
      cols = Object.keys(values);
    await run(
      env.DB,
      `INSERT INTO ${ident(job.name)} (${cols.map(ident).join(',')}) VALUES(${cols.map(() => '?').join(',')})`,
      Object.values(values),
    );
  }
  const dirty = () =>
    run(
      env.DB,
      "INSERT INTO control_mart_queue(account_id,order_id) VALUES(?,'order-1') ON CONFLICT(account_id,order_id) DO UPDATE SET dirty_version=dirty_version+1",
      [sampleAccount.id],
    );
  it('keeps SKU case, allocates fees with no SKU, and preserves repeated fee lines', async () => {
    for (const [sku, amount] of [
      ['SKU', '60'],
      ['sku', '40'],
    ])
      await raw('sp_orders', {
        amazon_order_id: 'order-1',
        sku,
        order_item_id: sku,
        report_date: '2026-10-01',
        asin: 'B000000001',
        purchase_date: '2026-10-01T00:00:00Z',
        quantity: '1',
        item_price: amount,
        item_status: 'Shipped',
      });
    for (const line of ['0', '1'])
      await raw('sp_settlements', {
        settlement_id: 'settle-1',
        source_line: line,
        order_id: 'order-1',
        sku: null,
        amount_type: 'ItemFees',
        amount_description: 'Commission',
        amount: '-5',
      });
    await dirty();
    await buildMarts(env);
    expect(await all(env.DB, 'SELECT sku,total_fees FROM final_fees ORDER BY sku')).toEqual([
      { sku: 'SKU', total_fees: -6 },
      { sku: 'sku', total_fees: -4 },
    ]);
    expect(await all(env.DB, 'SELECT * FROM fees')).toHaveLength(2);
    expect(await all(env.DB, 'SELECT * FROM control_mart_queue')).toHaveLength(0);
  });
  it('rebuilds the original order for a late return and keeps unknown refund value NULL', async () => {
    await raw('sp_orders', {
      amazon_order_id: 'order-1',
      sku: 'SKU',
      order_item_id: 'item-1',
      report_date: '2026-01-01',
      asin: 'B000000001',
      purchase_date: '2026-01-01T00:00:00Z',
      quantity: '2',
      item_price: '100',
      item_status: 'Shipped',
    });
    await dirty();
    await buildMarts(env);
    await raw('sp_returns', {
      return_event_id: 'rma-1',
      order_id: 'order-1',
      merchant_sku: 'SKU',
      return_quantity: '1',
      refunded_amount: null,
    });
    await dirty();
    await buildMarts(env);
    expect(await one(env.DB, 'SELECT order_date,return_qty,nmv FROM orders')).toEqual({
      order_date: '2026-01-01',
      return_qty: 1,
      nmv: null,
    });
    expect(await one(env.DB, 'SELECT pending_changes,has_each_source FROM orders_pnl')).toEqual({
      pending_changes: 0,
      has_each_source: 0,
    });
  });
});
