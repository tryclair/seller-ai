-- Integrations are listed in code (src/integrations/catalog.ts), so the table no longer limits
-- which ids it accepts. SQLite cannot drop a CHECK, so the table is rebuilt.
CREATE TABLE control_integrations_new (
 provider TEXT PRIMARY KEY CHECK(provider NOT GLOB '*[^a-z0-9_]*' AND length(provider) BETWEEN 2 AND 30),
 secret_enc TEXT NOT NULL,
 hint TEXT NOT NULL,
 updated_at TEXT NOT NULL
);
INSERT INTO control_integrations_new SELECT provider,secret_enc,hint,updated_at FROM control_integrations;
DROP TABLE control_integrations;
ALTER TABLE control_integrations_new RENAME TO control_integrations;
