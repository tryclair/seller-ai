-- Aggregates, P&L marts, and read views.
CREATE TABLE agg_ads_daily(account_id TEXT NOT NULL,report_date TEXT NOT NULL,ad_product TEXT NOT NULL,campaign_id TEXT NOT NULL,campaign TEXT,impressions INTEGER,clicks INTEGER,spend REAL,sales REAL,orders INTEGER,units INTEGER,PRIMARY KEY(account_id,report_date,ad_product,campaign_id));
CREATE TABLE returns_clean(account_id TEXT NOT NULL,order_id TEXT NOT NULL,sku TEXT NOT NULL,return_quantity INTEGER,refund_amount REAL,PRIMARY KEY(account_id,order_id,sku));
CREATE TABLE orders(account_id TEXT NOT NULL,order_id TEXT NOT NULL,sku TEXT NOT NULL,asin TEXT,name TEXT,order_date TEXT,sale_qty INTEGER,return_qty INTEGER,cancel_qty INTEGER,net_qty INTEGER,gmv REAL,taxes REAL,nmv REAL,PRIMARY KEY(account_id,order_id,sku));
CREATE TABLE final_fees(account_id TEXT NOT NULL,order_id TEXT NOT NULL,sku TEXT NOT NULL,fee_breakdown TEXT NOT NULL,total_fees REAL NOT NULL,PRIMARY KEY(account_id,order_id,sku));
CREATE TABLE fees(account_id TEXT NOT NULL,order_id TEXT NOT NULL,sku TEXT NOT NULL,asin TEXT,fee_breakdown TEXT NOT NULL,total_mpe REAL NOT NULL,PRIMARY KEY(account_id,order_id,sku));
CREATE VIEW ads_daily AS SELECT d.*,a.business_key,a.marketplace_id,a.currency_code,a.source_timezone FROM agg_ads_daily d JOIN accounts a ON a.id=d.account_id;
CREATE VIEW sales_daily AS SELECT d.account_id,d.report_date,d.parent_asin,d.child_asin,d.units_ordered,d.ordered_product_sales_amount,d.sessions,d.page_views,a.business_key,a.marketplace_id,a.currency_code,a.source_timezone FROM sp_sales_traffic d JOIN accounts a ON a.id=d.account_id;
CREATE VIEW orders_pnl AS
SELECT o.*,f.fee_breakdown,f.total_mpe,o.nmv+f.total_mpe AS net_after_fees,a.business_key,a.currency_code,a.marketplace_id,ms.built_at,ms.source_versions,
 EXISTS(SELECT 1 FROM control_mart_queue q WHERE q.account_id=o.account_id AND q.order_id=o.order_id) AS pending_changes,
 (SELECT count(DISTINCT p.job)=3 FROM control_partitions p WHERE p.account_id=o.account_id AND p.job IN ('sp_orders','sp_returns','sp_settlements') AND p.status='published' AND NOT p.partition_key LIKE 'scan:%') AS has_each_source,
 EXISTS(SELECT 1 FROM control_partitions p WHERE p.account_id=o.account_id AND p.job IN ('sp_orders','sp_returns','sp_settlements') AND p.status='unavailable') AS has_source_gaps
FROM orders o LEFT JOIN fees f ON f.account_id=o.account_id AND f.order_id=o.order_id AND f.sku=o.sku
JOIN accounts a ON a.id=o.account_id LEFT JOIN control_mart_state ms ON ms.account_id=o.account_id AND ms.order_id=o.order_id;
CREATE VIEW mart_status AS
SELECT a.id AS account_id,
 (SELECT count(*) FROM control_mart_queue q WHERE q.account_id=a.id) AS pending_orders,
 (SELECT min(due_at) FROM control_mart_queue q WHERE q.account_id=a.id) AS oldest_due_at,
 (SELECT max(last_error) FROM control_mart_queue q WHERE q.account_id=a.id) AS last_error,
 (SELECT min(built_at) FROM control_mart_state s WHERE s.account_id=a.id) AS oldest_build_at,
 (SELECT max(built_at) FROM control_mart_state s WHERE s.account_id=a.id) AS newest_build_at
FROM accounts a WHERE a.kind='seller';
