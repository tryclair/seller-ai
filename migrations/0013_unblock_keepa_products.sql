-- Keepa product details were blocked as "incomplete_products" because the engine read a domain
-- field Keepa does not send (it sends domainId). The engine now reads domainId, so let those
-- blocked jobs run again. The run is due in ten minutes, after the new Worker is live, so the old
-- Worker cannot claim it during the deploy.
UPDATE control_pipeline_state
SET blocked_reason = NULL,
  last_error = NULL,
  next_due_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+10 minutes')
WHERE job = 'ext_product_details'
  AND blocked_reason = 'incomplete_products'
  AND active_run_id IS NULL;
