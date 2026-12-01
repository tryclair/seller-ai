-- The campaign pages on the setup page are back (0009 dropped these); they read one campaign's
-- last 30 days at a time.
CREATE INDEX IF NOT EXISTS "ads_sp_target_campaign" ON "ads_sp_target"(account_id,campaign_id,report_date);
CREATE INDEX IF NOT EXISTS "ads_sp_search_term_campaign" ON "ads_sp_search_term"(account_id,campaign_id,report_date);
CREATE INDEX IF NOT EXISTS "ads_sb_targeting_campaign" ON "ads_sb_targeting"(account_id,campaign_id,report_date);
CREATE INDEX IF NOT EXISTS "ads_sb_search_term_campaign" ON "ads_sb_search_term"(account_id,campaign_id,report_date);
CREATE INDEX IF NOT EXISTS "ads_sd_targeting_campaign" ON "ads_sd_targeting"(account_id,campaign_id,report_date);
