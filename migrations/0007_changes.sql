-- Changes Claude proposes on Amazon (ads and listings). Nothing is sent to Amazon until the set is
-- approved. Each set keeps every item's value before the change and its result, so it can be undone.
CREATE TABLE control_change_sets (
 id TEXT PRIMARY KEY,
 account_id TEXT NOT NULL REFERENCES control_accounts(id),
 title TEXT NOT NULL,
 reason TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('proposed','applying','applied','partly_applied','failed','discarded')),
 items TEXT NOT NULL,
 results TEXT,
 undo_of TEXT REFERENCES control_change_sets(id),
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 decided_at TEXT,
 applied_at TEXT
);
CREATE INDEX change_sets_by_account ON control_change_sets(account_id, created_at);
CREATE INDEX change_sets_by_status ON control_change_sets(status, created_at);
-- One row of setup-page settings for changes: who may approve, and the safety limits.
CREATE TABLE control_change_settings (
 id INTEGER PRIMARY KEY CHECK(id=1),
 chat_approval INTEGER NOT NULL DEFAULT 0 CHECK(chat_approval IN (0,1)),
 max_items INTEGER NOT NULL DEFAULT 300,
 max_bid_change_pct INTEGER NOT NULL DEFAULT 50,
 max_budget_increase_pct INTEGER NOT NULL DEFAULT 100,
 max_price_change_pct INTEGER NOT NULL DEFAULT 20,
 updated_at TEXT
);
INSERT INTO control_change_settings(id) VALUES(1);
