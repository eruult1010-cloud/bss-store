-- Owner (2026-12-26): open online ordering for both lifting belts.
UPDATE product_variants SET spec_status = 'owner_confirmed', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
  WHERE sku IN ('BELT-NGU-M', 'BELT-NPNG-L');
