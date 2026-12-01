-- The campaign analytics pages were removed again; their indexes go with them.
DROP INDEX IF EXISTS "ads_sp_target_campaign";
DROP INDEX IF EXISTS "ads_sp_search_term_campaign";
DROP INDEX IF EXISTS "ads_sb_targeting_campaign";
DROP INDEX IF EXISTS "ads_sb_search_term_campaign";
DROP INDEX IF EXISTS "ads_sd_targeting_campaign";
