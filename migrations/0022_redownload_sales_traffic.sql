-- Sales and Traffic days stored before job version 2 each hold two calendar days. The engine sent
-- each local day as UTC instants and Amazon kept only their dates, so India's 1 Dec covered 30 Nov
-- and 1 Dec, and a US 1 Dec covered 1 and 2 Dec. Forget those days so the planner downloads each
-- one again with plain dates; publishing a day replaces its rows. Demo accounts are left alone.
-- The refill starts in ten minutes, after the new Worker is live, so the old Worker cannot claim it.
DELETE FROM control_partitions
WHERE job = 'sp_sales_traffic'
  AND account_id NOT IN (SELECT id FROM control_accounts WHERE amazon_id LIKE 'demo-%');

UPDATE control_pipeline_state
SET next_due_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+10 minutes')
WHERE job = 'sp_sales_traffic'
  AND blocked_reason IS NULL
  AND active_run_id IS NULL;
