-- Keys for outside data services, added on the setup page. Encrypted with TOKEN_ENC_KEY.
CREATE TABLE control_integrations (
 provider TEXT PRIMARY KEY CHECK(provider IN ('keepa','junglescout')),
 secret_enc TEXT NOT NULL,
 hint TEXT NOT NULL,
 updated_at TEXT NOT NULL
);
