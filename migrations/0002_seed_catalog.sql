-- BSS Stage F · initial confirmed catalog (exactly three BSS products) and safe default settings.
-- Stock is 0 and unconfirmed: nothing can be purchased until the owner enters real stock.
-- Bank details are intentionally empty: live ordering stays disabled until the owner configures and activates it.

INSERT INTO categories (id, slug, name, sort) VALUES
  (1, 'whey', 'Шар сүүний уураг', 1),
  (2, 'creatine', 'Креатин', 2);

INSERT INTO products (id, slug, brand, name, category_id, description, spec_note, usage_note, source_url, experience, featured, sort) VALUES
  (1, 'gold-standard-whey', 'Optimum Nutrition', 'Gold Standard 100% Whey', 1,
   'Сүүн шоколадны амттай шар сүүний уураг. Савлагааны жин, порцын тоо болон үнэ нь BSS-ийн зарын мэдээлэл.',
   'Зарт: 2.56 кг, 80 порц, порцод 24 г уураг. Үйлдвэрлэгчийн нээлттэй хуудсанд 24 г уураг, Extreme Milk Chocolate амт бий. Яг 2.56 кг / 80 порцтой савлагааг эзэн батлах шаардлагатай (EU хуудсанд 2.25 кг / 75 порц).',
   'Үйлдвэрлэгчийн ерөнхий зааварт хүйтэн ус эсвэл сүүнд хийж уустал нь хутгах буюу сэгсрэхийг заасан. Савлагаан дээрх заавар, найрлага, анхааруулгыг шалгана уу.',
   'https://www.optimumnutrition.com/en-us/products/gold-standard-100-whey-protein-powder', 'gold', 1, 1),
  (2, 'muscletech-whey', 'MuscleTech', '100% Whey Protein', 1,
   'Гурвалсан шоколадны амттай шар сүүний уураг. Амт, жин, уургийн хэмжээ нь BSS-ийн зарын мэдээлэл.',
   'Зарт: 2.4 кг, порцод 24 г уураг. Яг энэ хувилбар болон 24 г-ыг үйлдвэрлэгчийн жагсаалтаас хараат бусаар баталж чадаагүй. Порцын тоо тодорхойгүй.',
   'Савлагаан дээрх заавар, найрлага, харшил үүсгэгчийн мэдээллийг шалгана уу.',
   'https://www.muscletech.com/collections/protein-peptides', 'tech', 1, 2),
  (3, 'micronized-creatine', 'Optimum Nutrition', 'Micronized Creatine Powder', 2,
   'Амт оруулаагүй, нунтаг хэлбэрийн креатин моногидрат.',
   'Зарт: 300 г, 60 порц. Үйлдвэрлэгчийн 60 порцтой (0.66 фунт) хувилбарын мэдээлэлтэй нийцнэ. Эзэн бодит савлагаагаар батална.',
   'Үйлдвэрлэгчийн зааварт хүйтэн усанд хийж уустал нь хутгана гэжээ. Савлагаан дээрх заавар, анхааруулгыг шалгана уу.',
   'https://www.optimumnutrition.com/en-us/products/creatine-monohydrate-micronized-powder', 'crea', 1, 3);

INSERT INTO product_variants (id, product_id, sku, flavor, size_label, net_weight_g, servings, protein_g_per_serving, price_mnt, spec_status, availability_mode) VALUES
  (1, 1, 'ON-GSW-EMC-2560', 'Extreme Milk Chocolate', '2.56 кг', 2560, 80, 24, 399000, 'advertised', 'stock'),
  (2, 2, 'MT-WHEY-TCS-2400', 'Triple Chocolate Supreme', '2.4 кг', 2400, NULL, 24, 199000, 'advertised', 'stock'),
  (3, 3, 'ON-CREA-UNF-300', 'Unflavored', '300 г', 300, 60, NULL, 119000, 'advertised', 'stock');

INSERT INTO inventory (variant_id, on_hand, reserved, confirmed, low_stock_threshold) VALUES
  (1, 0, 0, 0, 3), (2, 0, 0, 0, 3), (3, 0, 0, 0, 3);

INSERT INTO product_images (product_id, storage, path, small_path, alt, role, width, height, sort) VALUES
  (1, 'static', 'assets/gold.webp', 'assets/gold-sm.webp', 'Gold Standard 100% Whey · Extreme Milk Chocolate', 'primary', 392, 490, 0),
  (2, 'static', 'assets/tech.webp', 'assets/tech-sm.webp', 'MuscleTech 100% Whey Protein · Triple Chocolate Supreme', 'primary', 460, 489, 0),
  (3, 'static', 'assets/crea.webp', 'assets/crea-sm.webp', 'Optimum Nutrition Micronized Creatine Powder', 'primary', 384, 409, 0),
  (1, 'static', 'assets/cat0.webp', NULL, 'Шоколадны дүрслэл', 'gallery', 621, 621, 1),
  (2, 'static', 'assets/cat3.webp', NULL, 'Шоколадан нунтгийн дүрслэл', 'gallery', 621, 621, 1),
  (3, 'static', 'assets/cat1.webp', NULL, 'Цагаан нунтгийн дүрслэл', 'gallery', 621, 621, 1);

INSERT INTO settings (key, value) VALUES
  ('contact', '{"phone":"89998781","instagram":"best_sellingstore_","email":"","confirmed":false}'),
  ('bank', '{"bank_name":"","account_holder":"","account_number":"","instructions":"Гүйлгээний утгад захиалгын дугаараа заавал бичнэ үү. Төлбөрийг ажилтан банкны хуулгаас гараар шалгана."}'),
  ('homepage', '{"kicker":"BEST SELLING STORE","title":"BUILT FOR THE","line":"NEXT LEVEL.","subtitle":"Өөрийнхөө дараагийн түвшинд хүр.","promo":""}'),
  ('policies', '{"privacy":"","returns":"","delivery":""}'),
  ('pickup', '{"enabled":false,"details":""}'),
  ('ordering', '{"live":false,"reservation_hours":24,"reservation_confirmed":false,"max_qty_per_item":10,"receipt_max_mb":8,"receipt_retention_days":0,"activated_at":null,"activated_by":null}'),
  ('launch', '{"media_rights_confirmed":false}');
