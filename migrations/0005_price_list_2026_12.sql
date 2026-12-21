-- BSS · owner's price list of 2026-12-21 (Baraa_Une_Jagsaalt.pdf) and the owner's product photos.
-- Adds the products of the list next to the existing three. Gold Standard 100% Whey is in both:
-- its new 2.27 кг Double Rich Chocolate pack at 699,000 ₮ becomes the variant on sale, and the old
-- 2.56 кг variant is switched off (kept, not deleted, so past orders and stock history stay intact).
-- Sizes, servings and prices come from the price list; flavours and protein per serving from the pack photos.
-- No stock counts were given: new variants show «Үлдэгдэл лавлана уу» until the owner enters stock in admin.
-- Written with slugs/SKUs and INSERT OR IGNORE (no fixed ids), so it never collides with anything added in admin.

INSERT OR IGNORE INTO categories (slug, name, sort) VALUES
  ('protein-mass', 'Уураг & жин нэмэгч', 1),
  ('energy-recovery', 'Эрч хүч & сэргээлт', 3),
  ('health-vitamins', 'Эрүүл мэнд & амин дэм', 4),
  ('lifting-belts', 'Бэлтгэлийн бүс', 5);

UPDATE products SET category_id = (SELECT id FROM categories WHERE slug = 'protein-mass'), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
  WHERE slug IN ('gold-standard-whey', 'muscletech-whey') AND category_id = (SELECT id FROM categories WHERE slug = 'whey');

-- Gold Standard 100% Whey: new pack and price.
INSERT OR IGNORE INTO product_variants (product_id, sku, flavor, size_label, net_weight_g, servings, protein_g_per_serving, price_mnt, spec_status, availability_mode)
  SELECT id, 'ON-GSW-DRC-2270', 'Double Rich Chocolate', '2.27 кг', 2270, 74, 24, 699000, 'advertised', 'stock' FROM products WHERE slug = 'gold-standard-whey';
UPDATE product_variants SET active = 0, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
  WHERE sku = 'ON-GSW-EMC-2560' AND EXISTS (SELECT 1 FROM product_variants WHERE sku = 'ON-GSW-DRC-2270');
UPDATE products SET description = 'Double Rich Chocolate амттай шар сүүний уураг. 2.27 кг (5 lb) савлагаа, 74 порц, порц бүрд 24 г уураг.', spec_note = '', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
  WHERE slug = 'gold-standard-whey';
UPDATE product_images SET path = 'assets/gold-drc.webp', small_path = 'assets/gold-drc-sm.webp', alt = 'Gold Standard 100% Whey · Double Rich Chocolate', width = 610, height = 720
  WHERE product_id = (SELECT id FROM products WHERE slug = 'gold-standard-whey') AND storage = 'static' AND role = 'primary' AND path = 'assets/gold.webp';

-- New products.
INSERT OR IGNORE INTO products (slug, brand, name, category_id, description, spec_note, usage_note, featured, sort) VALUES
  ('platinum-hydro-whey', 'Optimum Nutrition', 'Platinum Hydro Whey', (SELECT id FROM categories WHERE slug = 'protein-mass'),
   'Гидролизжсон шар сүүний уургийн изолят. Turbo Chocolate амт, 40 порц, порц бүрд 30 г уураг.', '',
   'Савлагаан дээрх заавар, найрлага, анхааруулгыг шалгана уу.', 0, 10),
  ('nitro-tech', 'MuscleTech', 'Nitro-Tech Whey Protein', (SELECT id FROM categories WHERE slug = 'protein-mass'),
   'Шар сүүний уураг. Vanilla Cream амт, 1.81 кг (4 lb) савлагаа, 35–40 порц, порц бүрд 30 г уураг, 3 г креатин.', '',
   'Савлагаан дээрх заавар, найрлага, анхааруулгыг шалгана уу.', 0, 11),
  ('mass-tech', 'MuscleTech', 'Mass-Tech Extreme 2000', (SELECT id FROM categories WHERE slug = 'protein-mass'),
   'Жин нэмэгч. Triple Chocolate Brownie амт, 3.18 кг савлагаа. Албан ёсны дэлгүүрээс авсан.', '',
   'Савлагаан дээрх заавар, найрлага, анхааруулгыг шалгана уу.', 0, 12),
  ('platinum-eaa', 'MuscleTech', 'Platinum 100% EAA+', (SELECT id FROM categories WHERE slug = 'energy-recovery'),
   'Зайлшгүй амин хүчил, электролиттэй. Grape амт, 393 г савлагаа, 30 порц.', '',
   'Савлагаан дээрх заавар, найрлага, анхааруулгыг шалгана уу.', 0, 13),
  ('c4-pre-workout', 'Cellucor', 'C4 Sport Pre-Workout', (SELECT id FROM categories WHERE slug = 'energy-recovery'),
   'Бэлтгэлийн өмнөх нэмэлт. Watermelon амт, 50 порц.', '',
   'Кофеин агуулдаг. Савлагаан дээрх заавар, анхааруулгыг шалгана уу.', 0, 14),
  ('gold-standard-pre-workout', 'Optimum Nutrition', 'Gold Standard Pre-Workout', (SELECT id FROM categories WHERE slug = 'energy-recovery'),
   'Бэлтгэлийн өмнөх нэмэлт. Watermelon Candy амт, 300 г савлагаа, 30 порц.', '',
   'Кофеин агуулдаг. Савлагаан дээрх заавар, анхааруулгыг шалгана уу.', 0, 15),
  ('allmax-aminocore-bcaa', 'AllMax', 'Aminocore BCAA', (SELECT id FROM categories WHERE slug = 'energy-recovery'),
   'Салаалсан гинжит амин хүчил (BCAA). Watermelon амт, 30 порц.', '',
   'Савлагаан дээрх заавар, найрлага, анхааруулгыг шалгана уу.', 0, 16),
  ('omega-3', 'Sports Research', 'Triple Strength Omega-3 Fish Oil', (SELECT id FROM categories WHERE slug = 'health-vitamins'),
   'Загасны тосны Омега-3, зөөлөн капсул. 150 капсул.', '',
   'Савлагаан дээрх заавар, анхааруулгыг шалгана уу.', 0, 17),
  ('belt-never-give-up', 'Бэлтгэлийн хэрэгсэл', 'Бэлтгэлийн бүс «Never Give Up»', (SELECT id FROM categories WHERE slug = 'lifting-belts'),
   'Бэлтгэлийн бүс. Өргөн 15 см. Хэмжээ M: бэлхүүсний тойрог 75–86 см.', '', '', 0, 18),
  ('belt-no-pain-no-gain', 'Бэлтгэлийн хэрэгсэл', 'Бэлтгэлийн бүс «No Pain No Gain»', (SELECT id FROM categories WHERE slug = 'lifting-belts'),
   'Бэлтгэлийн бүс. Өргөн 15 см. Хэмжээ L: бэлхүүсний тойрог 87–100 см.', '', '', 0, 19);

INSERT OR IGNORE INTO product_variants (product_id, sku, flavor, size_label, net_weight_g, servings, protein_g_per_serving, price_mnt, spec_status, availability_mode)
  SELECT id, 'ON-HYDRO-TCH-40', 'Turbo Chocolate', '40 порц', NULL, 40, 30, 799000, 'advertised', 'stock' FROM products WHERE slug = 'platinum-hydro-whey';
INSERT OR IGNORE INTO product_variants (product_id, sku, flavor, size_label, net_weight_g, servings, protein_g_per_serving, price_mnt, spec_status, availability_mode)
  SELECT id, 'MT-NITRO-VAN-1810', 'Vanilla Cream', '1.81 кг', 1810, NULL, 30, 499000, 'advertised', 'stock' FROM products WHERE slug = 'nitro-tech';
INSERT OR IGNORE INTO product_variants (product_id, sku, flavor, size_label, net_weight_g, servings, protein_g_per_serving, price_mnt, spec_status, availability_mode)
  SELECT id, 'MT-MASS-TCB-3180', 'Triple Chocolate Brownie', '3.18 кг', 3180, NULL, NULL, 399000, 'advertised', 'stock' FROM products WHERE slug = 'mass-tech';
INSERT OR IGNORE INTO product_variants (product_id, sku, flavor, size_label, net_weight_g, servings, protein_g_per_serving, price_mnt, spec_status, availability_mode)
  SELECT id, 'MT-EAA-GRP-393', 'Grape', '393 г', 393, 30, NULL, 279000, 'advertised', 'stock' FROM products WHERE slug = 'platinum-eaa';
INSERT OR IGNORE INTO product_variants (product_id, sku, flavor, size_label, net_weight_g, servings, protein_g_per_serving, price_mnt, spec_status, availability_mode)
  SELECT id, 'C4-SPORT-WML-50', 'Watermelon', '50 порц', NULL, 50, NULL, 269000, 'advertised', 'stock' FROM products WHERE slug = 'c4-pre-workout';
INSERT OR IGNORE INTO product_variants (product_id, sku, flavor, size_label, net_weight_g, servings, protein_g_per_serving, price_mnt, spec_status, availability_mode)
  SELECT id, 'ON-GSPRE-WMC-300', 'Watermelon Candy', '300 г', 300, 30, NULL, 249000, 'advertised', 'stock' FROM products WHERE slug = 'gold-standard-pre-workout';
INSERT OR IGNORE INTO product_variants (product_id, sku, flavor, size_label, net_weight_g, servings, protein_g_per_serving, price_mnt, spec_status, availability_mode)
  SELECT id, 'ALLMAX-BCAA-WML-30', 'Watermelon', '30 порц', NULL, 30, NULL, 249000, 'advertised', 'stock' FROM products WHERE slug = 'allmax-aminocore-bcaa';
INSERT OR IGNORE INTO product_variants (product_id, sku, flavor, size_label, net_weight_g, servings, protein_g_per_serving, price_mnt, spec_status, availability_mode)
  SELECT id, 'SR-OMEGA3-150', '', '150 капсул', NULL, NULL, NULL, 199000, 'advertised', 'stock' FROM products WHERE slug = 'omega-3';
INSERT OR IGNORE INTO product_variants (product_id, sku, flavor, size_label, net_weight_g, servings, protein_g_per_serving, price_mnt, spec_status, availability_mode)
  SELECT id, 'BELT-NGU-M', '', 'M · 75–86 см', NULL, NULL, NULL, 89000, 'advertised', 'stock' FROM products WHERE slug = 'belt-never-give-up';
INSERT OR IGNORE INTO product_variants (product_id, sku, flavor, size_label, net_weight_g, servings, protein_g_per_serving, price_mnt, spec_status, availability_mode)
  SELECT id, 'BELT-NPNG-L', '', 'L · 87–100 см', NULL, NULL, NULL, 89000, 'advertised', 'stock' FROM products WHERE slug = 'belt-no-pain-no-gain';

INSERT OR IGNORE INTO inventory (variant_id, on_hand, reserved, confirmed, low_stock_threshold)
  SELECT id, 0, 0, 0, 3 FROM product_variants WHERE sku IN ('ON-GSW-DRC-2270', 'ON-HYDRO-TCH-40', 'MT-NITRO-VAN-1810', 'MT-MASS-TCB-3180', 'MT-EAA-GRP-393',
    'C4-SPORT-WML-50', 'ON-GSPRE-WMC-300', 'ALLMAX-BCAA-WML-30', 'SR-OMEGA3-150', 'BELT-NGU-M', 'BELT-NPNG-L');

INSERT INTO product_images (product_id, storage, path, small_path, alt, role, width, height, sort)
  SELECT p.id, 'static', 'assets/gold-drc-scene.webp', NULL, 'Gold Standard 100% Whey · Double Rich Chocolate', 'gallery', 1000, 1000, 2 FROM products p WHERE p.slug = 'gold-standard-whey'
  AND NOT EXISTS (SELECT 1 FROM product_images x WHERE x.product_id = p.id AND x.path = 'assets/gold-drc-scene.webp');
INSERT INTO product_images (product_id, storage, path, small_path, alt, role, width, height, sort)
  SELECT p.id, 'static', 'assets/hydro-whey.webp', 'assets/hydro-whey-sm.webp', 'Optimum Nutrition Platinum Hydro Whey · Turbo Chocolate', 'primary', 469, 720, 0 FROM products p WHERE p.slug = 'platinum-hydro-whey'
  AND NOT EXISTS (SELECT 1 FROM product_images x WHERE x.product_id = p.id AND x.path = 'assets/hydro-whey.webp');
INSERT INTO product_images (product_id, storage, path, small_path, alt, role, width, height, sort)
  SELECT p.id, 'static', 'assets/hydro-whey-scene.webp', NULL, 'Platinum Hydro Whey', 'gallery', 642, 1000, 1 FROM products p WHERE p.slug = 'platinum-hydro-whey'
  AND NOT EXISTS (SELECT 1 FROM product_images x WHERE x.product_id = p.id AND x.path = 'assets/hydro-whey-scene.webp');
INSERT INTO product_images (product_id, storage, path, small_path, alt, role, width, height, sort)
  SELECT p.id, 'static', 'assets/nitro-tech.webp', 'assets/nitro-tech-sm.webp', 'MuscleTech Nitro-Tech · Vanilla Cream', 'primary', 552, 720, 0 FROM products p WHERE p.slug = 'nitro-tech'
  AND NOT EXISTS (SELECT 1 FROM product_images x WHERE x.product_id = p.id AND x.path = 'assets/nitro-tech.webp');
INSERT INTO product_images (product_id, storage, path, small_path, alt, role, width, height, sort)
  SELECT p.id, 'static', 'assets/nitro-tech-scene.webp', NULL, 'Nitro-Tech', 'gallery', 1000, 1000, 1 FROM products p WHERE p.slug = 'nitro-tech'
  AND NOT EXISTS (SELECT 1 FROM product_images x WHERE x.product_id = p.id AND x.path = 'assets/nitro-tech-scene.webp');
INSERT INTO product_images (product_id, storage, path, small_path, alt, role, width, height, sort)
  SELECT p.id, 'static', 'assets/mass-tech.webp', 'assets/mass-tech-sm.webp', 'MuscleTech Mass-Tech Extreme 2000 · Triple Chocolate Brownie', 'primary', 568, 720, 0 FROM products p WHERE p.slug = 'mass-tech'
  AND NOT EXISTS (SELECT 1 FROM product_images x WHERE x.product_id = p.id AND x.path = 'assets/mass-tech.webp');
INSERT INTO product_images (product_id, storage, path, small_path, alt, role, width, height, sort)
  SELECT p.id, 'static', 'assets/mass-tech-scene.webp', NULL, 'Mass-Tech Extreme 2000', 'gallery', 1000, 1000, 1 FROM products p WHERE p.slug = 'mass-tech'
  AND NOT EXISTS (SELECT 1 FROM product_images x WHERE x.product_id = p.id AND x.path = 'assets/mass-tech-scene.webp');
INSERT INTO product_images (product_id, storage, path, small_path, alt, role, width, height, sort)
  SELECT p.id, 'static', 'assets/eaa.webp', 'assets/eaa-sm.webp', 'MuscleTech Platinum 100% EAA+ · Grape', 'primary', 720, 711, 0 FROM products p WHERE p.slug = 'platinum-eaa'
  AND NOT EXISTS (SELECT 1 FROM product_images x WHERE x.product_id = p.id AND x.path = 'assets/eaa.webp');
INSERT INTO product_images (product_id, storage, path, small_path, alt, role, width, height, sort)
  SELECT p.id, 'static', 'assets/eaa-scene.webp', NULL, 'Platinum 100% EAA+', 'gallery', 1000, 1000, 1 FROM products p WHERE p.slug = 'platinum-eaa'
  AND NOT EXISTS (SELECT 1 FROM product_images x WHERE x.product_id = p.id AND x.path = 'assets/eaa-scene.webp');
INSERT INTO product_images (product_id, storage, path, small_path, alt, role, width, height, sort)
  SELECT p.id, 'static', 'assets/c4.webp', 'assets/c4-sm.webp', 'C4 Sport Pre-Workout · Watermelon', 'primary', 720, 677, 0 FROM products p WHERE p.slug = 'c4-pre-workout'
  AND NOT EXISTS (SELECT 1 FROM product_images x WHERE x.product_id = p.id AND x.path = 'assets/c4.webp');
INSERT INTO product_images (product_id, storage, path, small_path, alt, role, width, height, sort)
  SELECT p.id, 'static', 'assets/c4-scene.webp', NULL, 'C4 Sport Pre-Workout', 'gallery', 1000, 954, 1 FROM products p WHERE p.slug = 'c4-pre-workout'
  AND NOT EXISTS (SELECT 1 FROM product_images x WHERE x.product_id = p.id AND x.path = 'assets/c4-scene.webp');
INSERT INTO product_images (product_id, storage, path, small_path, alt, role, width, height, sort)
  SELECT p.id, 'static', 'assets/gs-preworkout.webp', 'assets/gs-preworkout-sm.webp', 'Optimum Nutrition Gold Standard Pre-Workout · Watermelon Candy', 'primary', 533, 720, 0 FROM products p WHERE p.slug = 'gold-standard-pre-workout'
  AND NOT EXISTS (SELECT 1 FROM product_images x WHERE x.product_id = p.id AND x.path = 'assets/gs-preworkout.webp');
INSERT INTO product_images (product_id, storage, path, small_path, alt, role, width, height, sort)
  SELECT p.id, 'static', 'assets/gs-preworkout-scene.webp', NULL, 'Gold Standard Pre-Workout', 'gallery', 1000, 1000, 1 FROM products p WHERE p.slug = 'gold-standard-pre-workout'
  AND NOT EXISTS (SELECT 1 FROM product_images x WHERE x.product_id = p.id AND x.path = 'assets/gs-preworkout-scene.webp');
INSERT INTO product_images (product_id, storage, path, small_path, alt, role, width, height, sort)
  SELECT p.id, 'static', 'assets/allmax-bcaa.webp', 'assets/allmax-bcaa-sm.webp', 'AllMax Aminocore BCAA · Watermelon', 'primary', 707, 720, 0 FROM products p WHERE p.slug = 'allmax-aminocore-bcaa'
  AND NOT EXISTS (SELECT 1 FROM product_images x WHERE x.product_id = p.id AND x.path = 'assets/allmax-bcaa.webp');
INSERT INTO product_images (product_id, storage, path, small_path, alt, role, width, height, sort)
  SELECT p.id, 'static', 'assets/allmax-bcaa-scene.webp', NULL, 'Aminocore BCAA', 'gallery', 1000, 1000, 1 FROM products p WHERE p.slug = 'allmax-aminocore-bcaa'
  AND NOT EXISTS (SELECT 1 FROM product_images x WHERE x.product_id = p.id AND x.path = 'assets/allmax-bcaa-scene.webp');
INSERT INTO product_images (product_id, storage, path, small_path, alt, role, width, height, sort)
  SELECT p.id, 'static', 'assets/omega3.webp', 'assets/omega3-sm.webp', 'Sports Research Triple Strength Omega-3 Fish Oil', 'primary', 445, 720, 0 FROM products p WHERE p.slug = 'omega-3'
  AND NOT EXISTS (SELECT 1 FROM product_images x WHERE x.product_id = p.id AND x.path = 'assets/omega3.webp');
INSERT INTO product_images (product_id, storage, path, small_path, alt, role, width, height, sort)
  SELECT p.id, 'static', 'assets/omega3-scene.webp', NULL, 'Omega-3 Fish Oil', 'gallery', 667, 1000, 1 FROM products p WHERE p.slug = 'omega-3'
  AND NOT EXISTS (SELECT 1 FROM product_images x WHERE x.product_id = p.id AND x.path = 'assets/omega3-scene.webp');
INSERT INTO product_images (product_id, storage, path, small_path, alt, role, width, height, sort)
  SELECT p.id, 'static', 'assets/belt-ngu.webp', 'assets/belt-ngu-sm.webp', 'Бэлтгэлийн бүс Never Give Up', 'primary', 720, 501, 0 FROM products p WHERE p.slug = 'belt-never-give-up'
  AND NOT EXISTS (SELECT 1 FROM product_images x WHERE x.product_id = p.id AND x.path = 'assets/belt-ngu.webp');
INSERT INTO product_images (product_id, storage, path, small_path, alt, role, width, height, sort)
  SELECT p.id, 'static', 'assets/belt-ngu-scene.webp', NULL, 'Бэлтгэлийн бүс Never Give Up', 'gallery', 1000, 1000, 1 FROM products p WHERE p.slug = 'belt-never-give-up'
  AND NOT EXISTS (SELECT 1 FROM product_images x WHERE x.product_id = p.id AND x.path = 'assets/belt-ngu-scene.webp');
INSERT INTO product_images (product_id, storage, path, small_path, alt, role, width, height, sort)
  SELECT p.id, 'static', 'assets/belt-npng.webp', 'assets/belt-npng-sm.webp', 'Бэлтгэлийн бүс No Pain No Gain', 'primary', 720, 442, 0 FROM products p WHERE p.slug = 'belt-no-pain-no-gain'
  AND NOT EXISTS (SELECT 1 FROM product_images x WHERE x.product_id = p.id AND x.path = 'assets/belt-npng.webp');
INSERT INTO product_images (product_id, storage, path, small_path, alt, role, width, height, sort)
  SELECT p.id, 'static', 'assets/belt-npng-scene.webp', NULL, 'Бэлтгэлийн бүс No Pain No Gain', 'gallery', 1000, 1000, 1 FROM products p WHERE p.slug = 'belt-no-pain-no-gain'
  AND NOT EXISTS (SELECT 1 FROM product_images x WHERE x.product_id = p.id AND x.path = 'assets/belt-npng-scene.webp');
