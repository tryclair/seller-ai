-- Setup page sign-in links, browser sessions, and Amazon consents waiting to be finished.
-- Only hashes of the secrets are stored. Payloads are encrypted with TOKEN_ENC_KEY.
CREATE TABLE control_ui_tokens (
 hash TEXT PRIMARY KEY,
 kind TEXT NOT NULL CHECK(kind IN ('link','session','connect')),
 payload TEXT,
 expires_at TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX ui_tokens_expiry ON control_ui_tokens(expires_at);
