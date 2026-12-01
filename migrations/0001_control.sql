-- Control tables. Timestamps are ISO-8601 UTC text written by the Worker.
CREATE TABLE control_accounts (
 id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('ads','seller','vendor')),
 amazon_id TEXT NOT NULL, marketplace_id TEXT NOT NULL, business_key TEXT NOT NULL,
 country_code TEXT NOT NULL, region TEXT NOT NULL CHECK(region IN ('NA','EU','FE')),
 currency_code TEXT NOT NULL, source_timezone TEXT NOT NULL, name TEXT, advertiser_id TEXT,
 refresh_token_enc TEXT NOT NULL, lwa_client_id TEXT, lwa_client_secret_enc TEXT,
 credentials_version INTEGER NOT NULL DEFAULT 1,
 status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','paused','needs_reauth')),
 last_error TEXT, last_mint_ok_at TEXT,
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 UNIQUE(kind,amazon_id,marketplace_id)
);
CREATE TABLE control_requests (
 id TEXT PRIMARY KEY, idempotency_key TEXT NOT NULL UNIQUE, body_hash TEXT NOT NULL,
 method TEXT NOT NULL, path TEXT NOT NULL, work_items TEXT NOT NULL DEFAULT '[]',
 safe_response TEXT, created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE control_runs (
 id TEXT PRIMARY KEY CHECK(id GLOB '[a-zA-Z0-9_][a-zA-Z0-9_-]*' AND length(id) <= 100),
 account_id TEXT NOT NULL REFERENCES control_accounts(id), job TEXT NOT NULL,
 work_key TEXT NOT NULL, attempt_number INTEGER NOT NULL,
 request_id TEXT REFERENCES control_requests(id), request_item TEXT,
 root_run_id TEXT REFERENCES control_runs(id), retry_of TEXT REFERENCES control_runs(id),
 plan TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('queued','running','waiting','blocked','ok','failed','cancelled')),
 claim_version INTEGER NOT NULL,
 available_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 step TEXT, error_code TEXT, error TEXT, retryable INTEGER NOT NULL DEFAULT 0, heartbeat_at TEXT,
 started_at TEXT, finished_at TEXT,
 queued_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 published_result TEXT, UNIQUE(work_key,attempt_number)
);
CREATE UNIQUE INDEX runs_request_item ON control_runs(request_id,request_item) WHERE request_id IS NOT NULL;
CREATE INDEX runs_status ON control_runs(status,available_at);
CREATE INDEX runs_pair ON control_runs(account_id,job,queued_at);
CREATE INDEX runs_finished ON control_runs(finished_at) WHERE status IN ('ok','failed','blocked','cancelled');
CREATE TABLE control_pipeline_state (
 account_id TEXT NOT NULL REFERENCES control_accounts(id), job TEXT NOT NULL,
 enabled INTEGER NOT NULL DEFAULT 1, coverage_start TEXT, cursor_end TEXT,
 next_due_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), last_success_at TEXT, last_refresh_at TEXT,
 active_run_id TEXT REFERENCES control_runs(id), claim_version INTEGER NOT NULL DEFAULT 0,
 last_error TEXT, blocked_reason TEXT,
 refresh_next TEXT, refresh_target TEXT, refresh_as_of TEXT,
 PRIMARY KEY(account_id,job)
);
CREATE INDEX pipeline_due ON control_pipeline_state(next_due_at) WHERE enabled=1;
CREATE TABLE control_run_sources (
 id TEXT PRIMARY KEY, root_run_id TEXT NOT NULL REFERENCES control_runs(id), part_id TEXT NOT NULL,
 source_revision INTEGER NOT NULL, part TEXT NOT NULL, fingerprint TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('planned','requested','ready','archived','failed')),
 report_id TEXT, document_id TEXT, raw_manifest_key TEXT, chunk_manifest_key TEXT,
 captured_at TEXT, checksum TEXT, byte_count INTEGER, row_count INTEGER,
 deadline_at TEXT, UNIQUE(root_run_id,part_id,source_revision)
);
CREATE TABLE control_partitions (
 account_id TEXT NOT NULL REFERENCES control_accounts(id), job TEXT NOT NULL, partition_key TEXT NOT NULL,
 window_start TEXT, window_end TEXT, status TEXT NOT NULL CHECK(status IN ('published','unavailable')),
 source_generation INTEGER, raw_manifest_key TEXT, published_run_id TEXT REFERENCES control_runs(id),
 row_count INTEGER, is_empty INTEGER, source_captured_at TEXT, published_at TEXT,
 reason TEXT, source_revision_at TEXT, source_checksum TEXT,
 PRIMARY KEY(account_id,job,partition_key)
);
CREATE TABLE staging_rows (
 run_id TEXT NOT NULL REFERENCES control_runs(id), source_id TEXT NOT NULL REFERENCES control_run_sources(id),
 row_key TEXT NOT NULL, partition_key TEXT NOT NULL, row_hash TEXT NOT NULL, payload TEXT NOT NULL,
 PRIMARY KEY(run_id,source_id,row_key)
);
CREATE INDEX staged_partition ON staging_rows(run_id,partition_key);
CREATE TABLE staging_parts (
 run_id TEXT NOT NULL REFERENCES control_runs(id), source_id TEXT NOT NULL REFERENCES control_run_sources(id),
 chunk_key TEXT NOT NULL, row_count INTEGER NOT NULL, PRIMARY KEY(run_id,source_id,chunk_key)
);
CREATE TABLE control_api_budgets(scope_key TEXT NOT NULL,operation TEXT NOT NULL,next_allowed_at TEXT NOT NULL,pacing_ms INTEGER NOT NULL,PRIMARY KEY(scope_key,operation));
CREATE TABLE control_mart_queue(account_id TEXT NOT NULL REFERENCES control_accounts(id),order_id TEXT NOT NULL,dirty_version INTEGER NOT NULL DEFAULT 1,due_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),last_error TEXT,PRIMARY KEY(account_id,order_id));
CREATE TABLE control_mart_state(account_id TEXT NOT NULL REFERENCES control_accounts(id),order_id TEXT NOT NULL,build_id TEXT NOT NULL,built_at TEXT NOT NULL,source_versions TEXT NOT NULL,PRIMARY KEY(account_id,order_id));
CREATE TABLE control_alerts(day TEXT PRIMARY KEY,sent_at TEXT);
-- One rising number for every new source plan.
CREATE TABLE control_generation(id INTEGER PRIMARY KEY CHECK(id=1),value INTEGER NOT NULL);
INSERT INTO control_generation(id,value) VALUES(1,0);
-- A batch that inserts 0 here fails, which rolls the whole batch back. See src/db/client.ts.
CREATE TABLE control_fence(k INTEGER PRIMARY KEY,CONSTRAINT fence CHECK(k=1));
CREATE VIEW accounts AS SELECT id,kind,amazon_id,marketplace_id,business_key,country_code,region,currency_code,source_timezone,name,status FROM control_accounts;
CREATE VIEW sync_status AS
SELECT p.account_id,p.job,p.enabled,p.cursor_end,p.coverage_start,p.next_due_at,p.last_success_at,p.last_refresh_at,p.blocked_reason,p.last_error,p.active_run_id,r.status,r.step,r.error_code
FROM control_pipeline_state p LEFT JOIN control_runs r ON r.id=coalesce(p.active_run_id,
 (SELECT x.id FROM control_runs x WHERE x.account_id=p.account_id AND x.job=p.job ORDER BY x.queued_at DESC LIMIT 1));
CREATE VIEW source_freshness AS SELECT account_id,job,partition_key,status,source_captured_at,published_at,source_generation,row_count,is_empty,window_start,window_end,reason,source_revision_at,source_checksum FROM control_partitions;
