// Public catalog and authoritative server-side pricing.
import { HttpError, int, str } from './util.js';

export const AVAILABILITY_LABEL = { in_stock: 'Бэлэн байгаа', out_of_stock: 'Дууссан', preorder: 'Захиалгаар', unconfirmed: 'Үлдэгдэл лавлана уу', unavailable: 'Худалдаалахгүй' };

export function availabilityOf(v, maxPerItem) {
  const a = stockState(v, maxPerItem);
  // Specs not yet confirmed against the real pack: show the stock state, but sell by phone only.
  return v.spec_status === 'owner_confirmed' ? a : { ...a, max_qty: 0 };
}
function stockState(v, maxPerItem) {
  if (!v.active || v.product_status !== 'active' || v.availability_mode === 'unavailable') return { availability: 'unavailable', max_qty: 0 };
  if (v.availability_mode === 'preorder') return { availability: 'preorder', max_qty: maxPerItem };
  // Owner says it is in stock but has not entered the count: show it as available, sell by phone only.
  if (!v.confirmed) return v.shown_in_stock ? { availability: 'in_stock', max_qty: 0 } : { availability: 'unconfirmed', max_qty: 0 };
  const free = Math.max(0, (v.on_hand || 0) - (v.reserved || 0));
  return free > 0 ? { availability: 'in_stock', max_qty: Math.min(free, maxPerItem) } : { availability: 'out_of_stock', max_qty: 0 };
}

const VARIANT_SQL = `SELECT v.id, v.product_id, v.sku, v.flavor, v.size_label, v.net_weight_g, v.servings, v.protein_g_per_serving,
  v.price_mnt, v.spec_status, v.availability_mode, v.active, p.status AS product_status, p.brand, p.name,
  COALESCE(i.on_hand, 0) AS on_hand, COALESCE(i.reserved, 0) AS reserved, COALESCE(i.confirmed, 0) AS confirmed, COALESCE(i.shown_in_stock, 0) AS shown_in_stock, COALESCE(i.low_stock_threshold, 3) AS low_stock_threshold
  FROM product_variants v JOIN products p ON p.id = v.product_id LEFT JOIN inventory i ON i.variant_id = v.id`;

export async function loadCatalog(env, { includeArchived = false } = {}) {
  const where = includeArchived ? '' : `WHERE p.status = 'active'`;
  const [ps, vs, imgs] = await Promise.all([
    env.DB.prepare(`SELECT p.*, c.name AS category FROM products p LEFT JOIN categories c ON c.id = p.category_id ${where} ORDER BY p.sort, p.id`).all(),
    env.DB.prepare(`${VARIANT_SQL} ${includeArchived ? '' : `WHERE p.status = 'active' AND v.active = 1`} ORDER BY v.id`).all(),
    env.DB.prepare(`SELECT * FROM product_images ORDER BY product_id, sort, id`).all(),
  ]);
  return { products: ps.results, variants: vs.results, images: imgs.results };
}

const imgUrl = (i, small = false) => {
  const p = small ? i.small_path : i.path;
  if (!p) return null;
  return i.storage === 'r2' ? 'media/' + p : p;
};

export function shapePublic({ products, variants, images }, maxPerItem) {
  return products.map(p => ({
    slug: p.slug, brand: p.brand, name: p.name, category: p.category || '', description: p.description,
    spec_note: p.spec_note, usage_note: p.usage_note, source_url: p.source_url, experience: p.experience, featured: !!p.featured,
    images: images.filter(i => i.product_id === p.id).map(i => ({ src: imgUrl(i), small: imgUrl(i, true), alt: i.alt, role: i.role, width: i.width, height: i.height })),
    variants: variants.filter(v => v.product_id === p.id).map(v => {
      const a = availabilityOf(v, maxPerItem);
      return { sku: v.sku, flavor: v.flavor, size_label: v.size_label, net_weight_g: v.net_weight_g, servings: v.servings,
        protein_g: v.protein_g_per_serving, price_mnt: v.price_mnt, spec_status: v.spec_status, ...a,
        purchasable: (a.availability === 'in_stock' || a.availability === 'preorder') && a.max_qty > 0, availability_label: AVAILABILITY_LABEL[a.availability] };
    }),
  }));
}

export function parseItems(raw, maxPerItem) {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 20) throw new HttpError(400, 'invalid_items', 'Сагс хоосон эсвэл буруу');
  const merged = new Map();
  for (const it of raw) {
    if (!it || typeof it !== 'object') throw new HttpError(400, 'invalid_items');
    const sku = str(it.sku, { field: 'sku', required: true, max: 60, pattern: /^[A-Za-z0-9_-]+$/ });
    const qty = int(it.qty, { field: 'qty', min: 1, max: maxPerItem, required: true });
    merged.set(sku, (merged.get(sku) || 0) + qty);
  }
  for (const [sku, q] of merged) if (q > maxPerItem) throw new HttpError(400, 'invalid_number', 'qty', { field: 'qty', sku });
  return [...merged].map(([sku, qty]) => ({ sku, qty }));
}

// Server-authoritative quote. Never trusts client prices or totals.
export async function quote(env, items, delivery, settings) {
  const maxPerItem = settings.ordering.max_qty_per_item;
  const skus = items.map(i => i.sku);
  const { results } = await env.DB.prepare(`${VARIANT_SQL} WHERE v.sku IN (${skus.map(() => '?').join(',')})`).bind(...skus).all();
  const bySku = new Map(results.map(r => [r.sku, r]));
  const issues = [], lines = [];
  for (const it of items) {
    const v = bySku.get(it.sku);
    if (!v) { issues.push({ sku: it.sku, code: 'not_found' }); continue; }
    const a = availabilityOf(v, maxPerItem);
    if (a.availability === 'unavailable' || a.availability === 'unconfirmed' || a.availability === 'out_of_stock') issues.push({ sku: it.sku, code: a.availability, name: v.name });
    else if (it.qty > a.max_qty) issues.push({ sku: it.sku, code: 'insufficient', available: a.max_qty, name: v.name });
    lines.push({ variant_id: v.id, sku: v.sku, brand: v.brand, name: v.name, flavor: v.flavor, size_label: v.size_label,
      unit_price_mnt: v.price_mnt, qty: it.qty, line_total_mnt: v.price_mnt * it.qty, tracked: v.availability_mode === 'stock' ? 1 : 0, ...a });
  }
  const subtotal = lines.reduce((a, l) => a + l.line_total_mnt, 0);
  let fee = 0, zone = null, method = null;
  if (delivery) {
    method = delivery.method === 'pickup' ? 'pickup' : 'delivery';
    if (method === 'pickup') {
      if (!settings.pickup.enabled) issues.push({ code: 'pickup_disabled' });
    } else {
      const zid = Number(delivery.zone_id);
      zone = Number.isInteger(zid) ? await env.DB.prepare(`SELECT id, name, fee_mnt, eta_text FROM delivery_zones WHERE id = ? AND active = 1`).bind(zid).first() : null;
      if (!zone) issues.push({ code: 'zone_required' }); else fee = zone.fee_mnt;
    }
  }
  return { lines, subtotal_mnt: subtotal, delivery_fee_mnt: fee, total_mnt: subtotal + fee, zone, method, issues };
}
