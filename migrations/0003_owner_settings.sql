-- BSS Stage F · owner-supplied business settings (2026-12-18).
-- Supplied by the owner: receiving account (Голомт банк, holder and IBAN from the owner's bank app), delivery fee range 10,000–15,000 ₮,
-- Gold Standard currently sold out (stock confirmed as 0, "coming soon"); MuscleTech and Creatine in stock,
-- shown as «Бэлэн байгаа» until the owner enters the actual count in admin (no count is invented here),
-- MuscleTech 100% Whey = 60 servings, Gold Standard specs confirmed from the official pack front.
-- Still missing before live ordering: privacy and return policies,
-- confirmed contact phone, reservation time, MuscleTech and Creatine pack confirmation.

UPDATE settings SET value = json_set(value, '$.bank_name', 'Голомт банк', '$.account_holder', 'МӨНХБААТАР БАТБОЛД', '$.account_number', 'MN31 0015 0020 2515 2823'), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE key = 'bank';
UPDATE settings SET value = json_set(value, '$.soldout_note', 'Удахгүй ирнэ'), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE key = 'homepage';
UPDATE settings SET value = json_set(value, '$.delivery', 'Хүргэлтийн төлбөр 10,000–15,000 ₮, хүргэх бүсээс хамаарна.'), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE key = 'policies';

INSERT INTO delivery_zones (name, fee_mnt, eta_text, active, sort) VALUES
  ('Хүргэлт · ойрын бүс', 10000, '', 1, 1),
  ('Хүргэлт · алсын бүс', 15000, '', 1, 2);

-- In stock, count not entered yet: the shop shows «Бэлэн байгаа» with a phone order button, but nothing can be
-- reserved online until the owner enters the real quantity (that sets confirmed = 1 and replaces this flag).
ALTER TABLE inventory ADD COLUMN shown_in_stock INTEGER NOT NULL DEFAULT 0 CHECK (shown_in_stock IN (0, 1));
-- Gold Standard sold out for now: stock confirmed as zero by the owner, so the site shows «Дууссан».
UPDATE inventory SET on_hand = 0, confirmed = 1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE variant_id = 1 AND reserved = 0;
UPDATE inventory SET confirmed = 0, shown_in_stock = 1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE variant_id IN (2, 3);

UPDATE product_variants SET servings = 60, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE sku = 'MT-WHEY-TCS-2400';
UPDATE product_variants SET spec_status = 'owner_confirmed', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE sku = 'ON-GSW-EMC-2560';

UPDATE products SET description = 'Extreme Milk Chocolate амттай шар сүүний уураг. 2.56 кг савлагаа, 80 порц, порц бүрд 24 г уураг.', spec_note = '', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE slug = 'gold-standard-whey';
UPDATE products SET description = 'Triple Chocolate Supreme амттай шар сүүний уураг. 2.4 кг савлагаа, 60 порц, порц бүрд 24 г уураг.', spec_note = '', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE slug = 'muscletech-whey';
UPDATE products SET description = 'Амт оруулаагүй, нунтаг хэлбэрийн креатин моногидрат. 300 г савлагаа, 60 порц.', spec_note = '', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE slug = 'micronized-creatine';

INSERT INTO inventory_movements (variant_id, kind, on_hand_change, reserved_change, reason) VALUES
  (1, 'set', 0, 0, 'Эзэн: одоогоор дууссан, удахгүй ирнэ');

-- Sharper Gold Standard packshot from the owner's official pack image (background removed).
UPDATE product_images SET width = 720, height = 914 WHERE product_id = 1 AND path = 'assets/gold.webp';
