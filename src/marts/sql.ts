// Each statement binds ?1 = account_id and ?2 = JSON array of order IDs. Order matters.
export const MART_SQL = {
  returns_clean: `INSERT INTO returns_clean(account_id,order_id,sku,return_quantity,refund_amount)
SELECT account_id,order_id,merchant_sku,sum(return_quantity),CASE WHEN sum(refunded_amount IS NULL)>0 THEN NULL ELSE sum(refunded_amount) END
FROM sp_returns WHERE account_id=?1 AND order_id IN (SELECT value FROM json_each(?2)) GROUP BY account_id,order_id,merchant_sku`,
  orders: `WITH base AS (
 SELECT account_id,amazon_order_id AS order_id,sku,
 CASE WHEN count(DISTINCT asin)=1 THEN min(asin) END AS asin,min(product_name) AS name,min(report_date) AS order_date,
 sum(quantity) AS qty,sum(CASE WHEN lower(item_status)='cancelled' THEN quantity ELSE 0 END) AS cancelled,
 sum(coalesce(item_price,0)+coalesce(shipping_price,0)+coalesce(gift_wrap_price,0)) AS gmv,
 sum(coalesce(item_tax,0)+coalesce(shipping_tax,0)+coalesce(gift_wrap_tax,0)) AS taxes
 FROM sp_orders WHERE account_id=?1 AND amazon_order_id IN (SELECT value FROM json_each(?2)) GROUP BY account_id,amazon_order_id,sku
)
INSERT INTO orders(account_id,order_id,sku,asin,name,order_date,sale_qty,return_qty,cancel_qty,net_qty,gmv,taxes,nmv)
SELECT b.account_id,b.order_id,b.sku,b.asin,b.name,b.order_date,b.qty,coalesce(r.return_quantity,0),b.cancelled,
 b.qty-coalesce(r.return_quantity,0)-b.cancelled,b.gmv,b.taxes,
 CASE WHEN coalesce(r.return_quantity,0)>0 AND r.refund_amount IS NULL THEN NULL ELSE b.gmv-coalesce(r.refund_amount,0) END
FROM base b LEFT JOIN returns_clean r ON r.account_id=b.account_id AND r.order_id=b.order_id AND r.sku=b.sku`,
  final_fees: `WITH source AS (
 SELECT order_id,coalesce(sku,'') AS sku,amount_description AS category,sum(amount) AS amount
 FROM sp_settlements WHERE account_id=?1 AND order_id IN (SELECT value FROM json_each(?2))
 AND amount_type IN ('ItemFees','ShipmentFees','Other','other-transaction','Item Fee Adjustment','FBA Inventory Reimbursement','ItemPrice')
 AND lower(coalesce(amount_description,'')) NOT IN ('principal','shipping','gift wrap','goodwill','product tax','shipping tax','gift wrap tax')
 AND amount_description NOT LIKE '%balance%' AND amount_description NOT LIKE '%reserve%'
 GROUP BY order_id,coalesce(sku,''),amount_description
), weights AS (
 SELECT order_id,sku,CASE WHEN sum(gmv) OVER (PARTITION BY order_id)<>0 THEN gmv/sum(gmv) OVER (PARTITION BY order_id) ELSE 1.0/count(*) OVER (PARTITION BY order_id) END AS weight,
 row_number() OVER (PARTITION BY order_id ORDER BY sku) AS rn,count(*) OVER (PARTITION BY order_id) AS n
 FROM orders WHERE account_id=?1 AND order_id IN (SELECT value FROM json_each(?2))
), shared AS (
 SELECT w.order_id,w.sku,s.category,s.amount,w.rn,w.n,s.amount*w.weight AS share
 FROM weights w JOIN source s ON s.order_id=w.order_id AND s.sku=''
), allocated AS (
 SELECT order_id,sku,category,CASE WHEN rn=n THEN amount-coalesce(sum(share) OVER (PARTITION BY order_id,category ORDER BY rn ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING),0) ELSE share END AS amount FROM shared
 UNION ALL SELECT order_id,sku,category,amount FROM source WHERE sku<>''
), grouped AS (SELECT order_id,sku,category,sum(amount) AS amount FROM allocated GROUP BY order_id,sku,category), totals AS (
 SELECT order_id,sku,json_group_object(category,amount) AS detail,sum(amount) AS total FROM grouped GROUP BY order_id,sku
)
INSERT INTO final_fees(account_id,order_id,sku,fee_breakdown,total_fees)
SELECT o.account_id,o.order_id,o.sku,coalesce(t.detail,'{}'),coalesce(t.total,0) FROM orders o LEFT JOIN totals t ON t.order_id=o.order_id AND t.sku=o.sku
WHERE o.account_id=?1 AND o.order_id IN (SELECT value FROM json_each(?2))`,
  fees: `INSERT INTO fees(account_id,order_id,sku,asin,fee_breakdown,total_mpe)
SELECT f.account_id,f.order_id,f.sku,o.asin,f.fee_breakdown,f.total_fees
FROM final_fees f JOIN orders o ON o.account_id=f.account_id AND o.order_id=f.order_id AND o.sku=f.sku
WHERE f.account_id=?1 AND f.order_id IN (SELECT value FROM json_each(?2))`,
} as const;
