-- Keepa product details are now requested with Buy Box and rating data (buybox=1, rating=1).
-- Each product is refetched only when its last download is over 7 days old, so products fetched
-- before that change would keep missing ratings and reviews for up to a week. Date their last
-- download 8 days back so the next run fetches every product again. Rows and published data stay
-- as they are until the new download replaces them.
UPDATE control_partitions
SET source_captured_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-8 days')
WHERE job = 'ext_product_details'
  AND status = 'published'
  AND source_captured_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-8 days');
