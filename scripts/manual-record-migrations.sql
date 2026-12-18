-- Run this ONLY after you pasted 0001, 0002, 0003 and 0004 by hand in the D1 Console.
-- It records them as applied, so the Worker does not try to create the tables a second time.
CREATE TABLE IF NOT EXISTS d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL);
INSERT OR IGNORE INTO d1_migrations (name) VALUES ('0001_init.sql'), ('0002_seed_catalog.sql'), ('0003_owner_settings.sql'), ('0004_receipts_in_d1.sql');
