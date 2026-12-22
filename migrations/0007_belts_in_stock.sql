-- Owner (2026-12-22): both lifting belts are in stock, 20 of each.
INSERT INTO inventory_movements (variant_id, kind, on_hand_change, reserved_change, reason)
  SELECT i.variant_id, 'set', 20 - i.on_hand, 0, 'Эзэн: 20 ширхэг бэлэн'
  FROM inventory i JOIN product_variants v ON v.id = i.variant_id
  WHERE v.sku IN ('BELT-NGU-M', 'BELT-NPNG-L') AND i.reserved = 0;
UPDATE inventory SET on_hand = 20, confirmed = 1, shown_in_stock = 0, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
  WHERE reserved = 0 AND variant_id IN (SELECT id FROM product_variants WHERE sku IN ('BELT-NGU-M', 'BELT-NPNG-L'));
