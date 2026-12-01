-- Settlement reports for India (and other day-first marketplaces) write dates as
-- "20.11.2026". The engine only read "2026-11-20", so those settlement jobs were blocked
-- as "invalid_date". The engine now reads the day-first form, so let those jobs run again.
-- The run is due in ten minutes, after the new Worker is live, so the old Worker cannot
-- claim it during the deploy.
UPDATE control_pipeline_state
SET blocked_reason = NULL,
  last_error = NULL,
  next_due_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+10 minutes')
WHERE job = 'sp_settlements'
  AND blocked_reason = 'invalid_date'
  AND active_run_id IS NULL;
