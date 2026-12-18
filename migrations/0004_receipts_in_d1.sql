-- Receipts can be kept inside D1 when no R2 bucket is bound (owner chose not to enable R2).
-- Each row holds one small, already-validated image (the Worker caps it at 1 MB, well under D1's 2 MB row limit).
-- payment_receipts.r2_key keeps the storage key; keys that start with "d1:" live in this table.
CREATE TABLE receipt_blobs (
  key TEXT PRIMARY KEY,
  bytes BLOB NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
