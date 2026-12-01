-- Email login for the setup page through Cloudflare Access. One row while it is on.
-- The Cloudflare key is encrypted with TOKEN_ENC_KEY. aud stays empty until the login app exists.
CREATE TABLE control_access (
 id INTEGER PRIMARY KEY CHECK(id = 1),
 account_id TEXT NOT NULL,
 team_domain TEXT NOT NULL,
 host TEXT NOT NULL,
 token_enc TEXT NOT NULL,
 emails TEXT NOT NULL DEFAULT '[]',
 aud TEXT,
 app_id TEXT,
 open_app_id TEXT,
 policy_id TEXT,
 open_policy_id TEXT,
 updated_at TEXT NOT NULL
);
