-- Install settings saved on the setup page: the license key and broker address, or the owner's own
-- Amazon app keys (an Ads API app, an SP-API app, or both). Encrypted with TOKEN_ENC_KEY. A value
-- here wins over the same Worker secret. (0015 is taken by lean staging rows on another branch.)
CREATE TABLE control_settings (
 name TEXT PRIMARY KEY CHECK(name IN (
  'license','broker_url',
  'ads_client_id','ads_client_secret',
  'sp_client_id','sp_client_secret','sp_app_id','sp_app_draft'
 )),
 value_enc TEXT NOT NULL,
 hint TEXT NOT NULL,
 updated_at TEXT NOT NULL
);
