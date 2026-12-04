-- Seller Central catalog entries per listed ASIN, for Studio: title, brand, images and variation parent.
CREATE TABLE "sp_catalog_items" (account_id TEXT NOT NULL REFERENCES control_accounts(id),
 "asin" TEXT NOT NULL,
 "marketplace_id" TEXT NOT NULL,
 "title" TEXT,
 "brand" TEXT,
 "color" TEXT,
 "size" TEXT,
 "parent_asin" TEXT,
 "child_count" INTEGER,
 "main_image" TEXT,
 "images" TEXT,
 _row_hash TEXT NOT NULL, _loaded_at TEXT NOT NULL, _partition_key TEXT NOT NULL, _source_generation INTEGER NOT NULL,
 PRIMARY KEY(account_id,"asin","marketplace_id"));
CREATE INDEX "sp_catalog_items_partition" ON "sp_catalog_items"(account_id,_partition_key);
CREATE INDEX "sp_catalog_items_parent" ON "sp_catalog_items"(account_id,"parent_asin");

-- Studio: one row per Generate press (4 options), one row per option. Images live in R2 under studio/.
CREATE TABLE control_studio_runs (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES control_accounts(id),
  asin TEXT NOT NULL,
  parent_asin TEXT,
  image_type TEXT NOT NULL,
  source_image TEXT NOT NULL,
  notes TEXT,
  provider TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX control_studio_runs_product ON control_studio_runs(account_id, asin, created_at);
CREATE TABLE control_studio_images (
  run_id TEXT NOT NULL REFERENCES control_studio_runs(id),
  n INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  r2_key TEXT,
  mime TEXT,
  message TEXT,
  saved INTEGER NOT NULL DEFAULT 0,
  started_at TEXT,
  done_at TEXT,
  PRIMARY KEY (run_id, n)
);
