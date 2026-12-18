-- BSS Stage F · initial production schema (Cloudflare D1 / SQLite)
-- Money is stored as integer MNT. Timestamps are ISO-8601 UTC strings.
-- D1 enforces foreign keys by default.

CREATE TABLE categories (
  id INTEGER PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE CHECK (length(slug) BETWEEN 1 AND 60),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  sort INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE products (
  id INTEGER PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE CHECK (length(slug) BETWEEN 1 AND 60),
  brand TEXT NOT NULL CHECK (length(brand) BETWEEN 1 AND 80),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  category_id INTEGER REFERENCES categories(id),
  description TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 4000),
  spec_note TEXT NOT NULL DEFAULT '' CHECK (length(spec_note) <= 1000),
  usage_note TEXT NOT NULL DEFAULT '' CHECK (length(usage_note) <= 1000),
  source_url TEXT CHECK (source_url IS NULL OR source_url LIKE 'https://%'),
  experience TEXT CHECK (experience IS NULL OR experience IN ('gold','tech','crea')),
  featured INTEGER NOT NULL DEFAULT 0 CHECK (featured IN (0,1)),
  sort INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_products_status ON products(status, sort);

CREATE TABLE product_variants (
  id INTEGER PRIMARY KEY,
  product_id INTEGER NOT NULL REFERENCES products(id),
  sku TEXT NOT NULL UNIQUE CHECK (length(sku) BETWEEN 1 AND 60),
  flavor TEXT NOT NULL DEFAULT '' CHECK (length(flavor) <= 80),
  size_label TEXT NOT NULL CHECK (length(size_label) BETWEEN 1 AND 40),
  net_weight_g INTEGER CHECK (net_weight_g IS NULL OR net_weight_g > 0),
  servings INTEGER CHECK (servings IS NULL OR servings > 0),
  protein_g_per_serving REAL CHECK (protein_g_per_serving IS NULL OR protein_g_per_serving > 0),
  price_mnt INTEGER NOT NULL CHECK (price_mnt > 0 AND price_mnt <= 100000000),
  spec_status TEXT NOT NULL DEFAULT 'advertised' CHECK (spec_status IN ('advertised','owner_confirmed')),
  availability_mode TEXT NOT NULL DEFAULT 'stock' CHECK (availability_mode IN ('stock','preorder','unavailable')),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_variants_product ON product_variants(product_id);

CREATE TABLE product_images (
  id INTEGER PRIMARY KEY,
  product_id INTEGER NOT NULL REFERENCES products(id),
  storage TEXT NOT NULL CHECK (storage IN ('static','r2')),
  path TEXT NOT NULL CHECK (length(path) BETWEEN 1 AND 300),
  small_path TEXT,
  alt TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'gallery' CHECK (role IN ('primary','gallery')),
  width INTEGER, height INTEGER,
  sort INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_images_product ON product_images(product_id, sort);

-- Physical stock per variant. The CHECK constraints make overselling impossible:
-- any reservation that would push reserved above on_hand fails the whole D1 batch.
CREATE TABLE inventory (
  variant_id INTEGER PRIMARY KEY REFERENCES product_variants(id),
  on_hand INTEGER NOT NULL DEFAULT 0 CHECK (on_hand >= 0),
  reserved INTEGER NOT NULL DEFAULT 0 CHECK (reserved >= 0),
  confirmed INTEGER NOT NULL DEFAULT 0 CHECK (confirmed IN (0,1)),
  low_stock_threshold INTEGER NOT NULL DEFAULT 3 CHECK (low_stock_threshold >= 0),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK (reserved <= on_hand)
);

CREATE TABLE admin_roles (
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE CHECK (code IN ('owner','sales')),
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT ''
);
INSERT INTO admin_roles (id, code, name, description) VALUES
  (1, 'owner', 'Эзэн', 'Бүх эрх'),
  (2, 'sales', 'Борлуулалтын ажилтан', 'Захиалга, нөөц харах; төлбөр шалгах эрхийг тусад нь олгоно');

CREATE TABLE admin_users (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK (length(username) BETWEEN 3 AND 40),
  display_name TEXT NOT NULL CHECK (length(display_name) BETWEEN 1 AND 80),
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  password_iterations INTEGER NOT NULL,
  role_id INTEGER NOT NULL REFERENCES admin_roles(id),
  can_verify_payments INTEGER NOT NULL DEFAULT 0 CHECK (can_verify_payments IN (0,1)),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,
  last_login_at TEXT,
  password_changed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Only the SHA-256 hash of the session token is stored.
CREATE TABLE admin_sessions (
  id TEXT PRIMARY KEY,
  admin_id INTEGER NOT NULL REFERENCES admin_users(id),
  csrf_token TEXT NOT NULL,
  ip_hash TEXT,
  user_agent TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  last_seen_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  expires_at TEXT NOT NULL,
  revoked_at TEXT
);
CREATE INDEX idx_sessions_admin ON admin_sessions(admin_id);
CREATE INDEX idx_sessions_expiry ON admin_sessions(expires_at);

CREATE TABLE customers (
  id INTEGER PRIMARY KEY,
  phone TEXT NOT NULL UNIQUE CHECK (length(phone) = 8),
  name TEXT NOT NULL,
  email TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE delivery_zones (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  fee_mnt INTEGER NOT NULL CHECK (fee_mnt >= 0 AND fee_mnt <= 10000000),
  eta_text TEXT NOT NULL DEFAULT '' CHECK (length(eta_text) <= 200),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  sort INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE orders (
  id INTEGER PRIMARY KEY,
  reference TEXT NOT NULL UNIQUE,
  token_nonce TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  request_hash TEXT NOT NULL,
  customer_id INTEGER REFERENCES customers(id),
  customer_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT,
  city TEXT NOT NULL,
  district TEXT NOT NULL DEFAULT '',
  khoroo TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  customer_note TEXT NOT NULL DEFAULT '',
  delivery_method TEXT NOT NULL CHECK (delivery_method IN ('delivery','pickup')),
  delivery_zone_id INTEGER REFERENCES delivery_zones(id),
  delivery_zone_name TEXT NOT NULL DEFAULT '',
  subtotal_mnt INTEGER NOT NULL CHECK (subtotal_mnt > 0),
  delivery_fee_mnt INTEGER NOT NULL CHECK (delivery_fee_mnt >= 0),
  total_mnt INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('new','pending_payment','payment_review','paid','preparing','shipped','completed','cancelled')),
  payment_status TEXT NOT NULL DEFAULT 'unpaid' CHECK (payment_status IN ('unpaid','submitted','confirmed','rejected')),
  stock_state TEXT NOT NULL CHECK (stock_state IN ('none','reserved','committed','released','restocked')),
  reservation_expires_at TEXT,
  bank_snapshot TEXT NOT NULL,
  admin_seen_at TEXT,
  paid_at TEXT,
  cancelled_at TEXT,
  cancel_reason TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK (total_mnt = subtotal_mnt + delivery_fee_mnt)
);
CREATE INDEX idx_orders_status ON orders(status, created_at);
CREATE INDEX idx_orders_created ON orders(created_at);
CREATE INDEX idx_orders_phone ON orders(phone);
CREATE INDEX idx_orders_expiry ON orders(stock_state, reservation_expires_at);

CREATE TABLE order_items (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id),
  variant_id INTEGER NOT NULL REFERENCES product_variants(id),
  sku TEXT NOT NULL,
  brand TEXT NOT NULL,
  product_name TEXT NOT NULL,
  flavor TEXT NOT NULL DEFAULT '',
  size_label TEXT NOT NULL,
  unit_price_mnt INTEGER NOT NULL CHECK (unit_price_mnt > 0),
  quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 100),
  line_total_mnt INTEGER NOT NULL,
  stock_tracked INTEGER NOT NULL CHECK (stock_tracked IN (0,1)),
  CHECK (line_total_mnt = unit_price_mnt * quantity)
);
CREATE INDEX idx_items_order ON order_items(order_id);
CREATE INDEX idx_items_variant ON order_items(variant_id);

CREATE TABLE order_status_history (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id),
  from_status TEXT,
  to_status TEXT NOT NULL,
  actor_type TEXT NOT NULL CHECK (actor_type IN ('customer','admin','system')),
  admin_id INTEGER REFERENCES admin_users(id),
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_history_order ON order_status_history(order_id, id);

CREATE TABLE order_notes (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id),
  admin_id INTEGER NOT NULL REFERENCES admin_users(id),
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_notes_order ON order_notes(order_id);

CREATE TABLE inventory_movements (
  id INTEGER PRIMARY KEY,
  variant_id INTEGER NOT NULL REFERENCES product_variants(id),
  order_id INTEGER REFERENCES orders(id),
  kind TEXT NOT NULL CHECK (kind IN ('set','increase','decrease','reserve','release','commit','restock')),
  on_hand_change INTEGER NOT NULL DEFAULT 0,
  reserved_change INTEGER NOT NULL DEFAULT 0,
  reason TEXT NOT NULL DEFAULT '',
  admin_id INTEGER REFERENCES admin_users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_movements_variant ON inventory_movements(variant_id, id);
CREATE INDEX idx_movements_order ON inventory_movements(order_id);

CREATE TABLE payment_submissions (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id),
  idempotency_key TEXT NOT NULL,
  payer_name TEXT NOT NULL DEFAULT '',
  payer_bank TEXT NOT NULL DEFAULT '',
  transfer_note TEXT NOT NULL DEFAULT '',
  amount_mnt INTEGER CHECK (amount_mnt IS NULL OR amount_mnt >= 0),
  status TEXT NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted','confirmed','rejected')),
  reviewed_by INTEGER REFERENCES admin_users(id),
  reviewed_at TEXT,
  review_note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (order_id, idempotency_key)
);
CREATE INDEX idx_submissions_status ON payment_submissions(status, created_at);

CREATE TABLE payment_receipts (
  id INTEGER PRIMARY KEY,
  submission_id INTEGER NOT NULL REFERENCES payment_submissions(id),
  order_id INTEGER NOT NULL REFERENCES orders(id),
  r2_key TEXT NOT NULL UNIQUE,
  content_type TEXT NOT NULL CHECK (content_type IN ('image/jpeg','image/png','image/webp','application/pdf')),
  size_bytes INTEGER NOT NULL CHECK (size_bytes > 0),
  sha256 TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  deleted_at TEXT,
  deleted_reason TEXT
);
CREATE INDEX idx_receipts_order ON payment_receipts(order_id);

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_by INTEGER REFERENCES admin_users(id),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE audit_logs (
  id INTEGER PRIMARY KEY,
  admin_id INTEGER REFERENCES admin_users(id),
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL DEFAULT '',
  entity_id TEXT NOT NULL DEFAULT '',
  details TEXT NOT NULL DEFAULT '{}',
  ip_hash TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_audit_created ON audit_logs(created_at);

CREATE TABLE rate_limits (
  key TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL
);

CREATE TABLE notifications (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('webhook','email','sms')),
  order_id INTEGER REFERENCES orders(id),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sent','failed','skipped')),
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  sent_at TEXT
);
CREATE INDEX idx_notifications_status ON notifications(status, id);
