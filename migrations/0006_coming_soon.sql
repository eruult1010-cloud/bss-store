-- Owner (2026-12-21): every product except MuscleTech 100% Whey and Micronized Creatine is "Удахгүй ирнэ" for now.
-- Stock is set to a confirmed zero, so the site shows the coming-soon note and nothing can be ordered online.
-- Only variants with nothing reserved are touched; MuscleTech and Creatine stay as they are.
INSERT INTO inventory_movements (variant_id, kind, on_hand_change, reserved_change, reason)
  SELECT i.variant_id, 'set', -i.on_hand, 0, 'Эзэн: удахгүй ирнэ'
  FROM inventory i JOIN product_variants v ON v.id = i.variant_id JOIN products p ON p.id = v.product_id
  WHERE v.active = 1 AND p.slug NOT IN ('muscletech-whey', 'micronized-creatine') AND i.reserved = 0
    AND NOT (i.confirmed = 1 AND i.on_hand = 0);
UPDATE inventory SET on_hand = 0, confirmed = 1, shown_in_stock = 0, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
  WHERE reserved = 0 AND variant_id IN (
    SELECT v.id FROM product_variants v JOIN products p ON p.id = v.product_id
    WHERE v.active = 1 AND p.slug NOT IN ('muscletech-whey', 'micronized-creatine'));
UPDATE settings SET value = json_set(value, '$.soldout_note', 'Удахгүй ирнэ'), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
  WHERE key = 'homepage' AND COALESCE(json_extract(value, '$.soldout_note'), '') = '';
