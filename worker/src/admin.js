// Authenticated admin API. Every handler receives a verified `user` and checks a permission server-side.
import { HttpError, json, readJson, str, int, num, bool, csvCell, auditStmt, sniffType, nowIso, PHONE, EMAIL } from './util.js';
import { getReceiptBody, deleteReceiptBody, mediaEnabled } from './storage.js';
import { requirePerm, verifyPassword, hashPassword, validatePassword, USERNAME, changeOwnPassword } from './auth.js';
import { getSettings, settingStmt, launchChecklist } from './settings.js';
import { loadCatalog, availabilityOf } from './catalog.js';
import { STATUS_LABEL, NEXT_STATUS, confirmPayment, rejectPayment, advanceStatus, cancelOrder, expireReservations } from './orders.js';

const PAGE = 25;

export async function me(env, user) {
  return json({ user: { id: user.id, username: user.username, display_name: user.display_name, role: user.role, can_verify_payments: user.can_verify_payments },
    permissions: [...user.perms], csrf: user.csrf, status_labels: STATUS_LABEL, next_status: NEXT_STATUS, media_upload: mediaEnabled(env) });
}

export async function summary(env, user) {
  requirePerm(user, 'orders.view');
  await expireReservations(env, 25);
  const settings = await getSettings(env);
  const [byStatus, unread, subs, revenue, recent, catalog, checklist] = await Promise.all([
    env.DB.prepare(`SELECT status, COUNT(*) AS n FROM orders GROUP BY status`).all(),
    env.DB.prepare(`SELECT COUNT(*) AS n FROM orders WHERE admin_seen_at IS NULL`).first(),
    env.DB.prepare(`SELECT COUNT(*) AS n FROM payment_submissions WHERE status = 'submitted'`).first(),
    env.DB.prepare(`SELECT COALESCE(SUM(total_mnt), 0) AS total FROM orders WHERE payment_status = 'confirmed' AND status != 'cancelled'`).first(),
    env.DB.prepare(`SELECT id, reference, customer_name, total_mnt, status, payment_status, admin_seen_at, created_at FROM orders ORDER BY id DESC LIMIT 8`).all(),
    loadCatalog(env),
    launchChecklist(env, settings),
  ]);
  const counts = Object.fromEntries(Object.keys(STATUS_LABEL).map(k => [k, 0]));
  let total = 0; for (const r of byStatus.results) { counts[r.status] = r.n; total += r.n; }
  const inventory = catalog.variants.map(v => ({ sku: v.sku, name: v.name, size_label: v.size_label, flavor: v.flavor, on_hand: v.on_hand, reserved: v.reserved,
    available: Math.max(0, v.on_hand - v.reserved), confirmed: !!v.confirmed, shown_in_stock: !!v.shown_in_stock, low_stock_threshold: v.low_stock_threshold, mode: v.availability_mode,
    low: !!v.confirmed && v.availability_mode === 'stock' && v.on_hand - v.reserved <= v.low_stock_threshold }));
  return json({
    metrics: { total_orders: total, ...counts, unread: unread.n, submissions_waiting: subs.n, verified_revenue_mnt: revenue.total, product_count: catalog.products.length },
    inventory, low_stock: inventory.filter(i => i.low), recent: recent.results.map(o => ({ ...o, status_label: STATUS_LABEL[o.status] })),
    checklist, ordering_live: checklist.live, server_time: nowIso(),
  });
}

// ---------- orders ----------
export async function listOrders(env, user, url) {
  requirePerm(user, 'orders.view');
  const status = url.searchParams.get('status') || '';
  const q = (url.searchParams.get('q') || '').trim().slice(0, 60);
  const page = Math.max(1, Number(url.searchParams.get('page')) || 1);
  const where = [], args = [];
  if (status === 'unread') where.push('admin_seen_at IS NULL');
  else if (status === 'action') where.push(`status IN ('payment_review','paid','preparing') OR admin_seen_at IS NULL`);
  else if (status) { if (!STATUS_LABEL[status]) throw new HttpError(400, 'invalid_status'); where.push('status = ?'); args.push(status); }
  if (q) { where.push(`(reference LIKE ? OR phone LIKE ? OR customer_name LIKE ?)`); const like = '%' + q.replace(/[%_]/g, '') + '%'; args.push(like, like, like); }
  const w = where.length ? 'WHERE ' + where.map(x => '(' + x + ')').join(' AND ') : '';
  const [rows, count] = await Promise.all([
    env.DB.prepare(`SELECT id, reference, customer_name, phone, total_mnt, status, payment_status, admin_seen_at, created_at,
      (SELECT COUNT(*) FROM payment_submissions s WHERE s.order_id = orders.id AND s.status = 'submitted') AS waiting
      FROM orders ${w} ORDER BY id DESC LIMIT ? OFFSET ?`).bind(...args, PAGE, (page - 1) * PAGE).all(),
    env.DB.prepare(`SELECT COUNT(*) AS n FROM orders ${w}`).bind(...args).first(),
  ]);
  return json({ orders: rows.results.map(o => ({ ...o, status_label: STATUS_LABEL[o.status] })), total: count.n, page, page_size: PAGE });
}

export async function getOrder(env, user, id) {
  requirePerm(user, 'orders.view');
  const o = await env.DB.prepare(`SELECT * FROM orders WHERE id = ?`).bind(id).first();
  if (!o) throw new HttpError(404, 'not_found');
  const [items, history, notes, subs, receipts] = await Promise.all([
    env.DB.prepare(`SELECT * FROM order_items WHERE order_id = ? ORDER BY id`).bind(id).all(),
    env.DB.prepare(`SELECT h.*, u.display_name AS admin_name FROM order_status_history h LEFT JOIN admin_users u ON u.id = h.admin_id WHERE order_id = ? ORDER BY h.id`).bind(id).all(),
    env.DB.prepare(`SELECT n.*, u.display_name AS admin_name FROM order_notes n JOIN admin_users u ON u.id = n.admin_id WHERE order_id = ? ORDER BY n.id`).bind(id).all(),
    env.DB.prepare(`SELECT s.*, u.display_name AS reviewer FROM payment_submissions s LEFT JOIN admin_users u ON u.id = s.reviewed_by WHERE order_id = ? ORDER BY s.id`).bind(id).all(),
    env.DB.prepare(`SELECT id, submission_id, content_type, size_bytes, created_at, deleted_at FROM payment_receipts WHERE order_id = ? ORDER BY id`).bind(id).all(),
  ]);
  if (!o.admin_seen_at) await env.DB.prepare(`UPDATE orders SET admin_seen_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`).bind(id).run();
  const canReceipts = user.perms.has('receipts.view');
  const { token_nonce, idempotency_key, request_hash, ...safe } = o;
  return json({
    order: { ...safe, status_label: STATUS_LABEL[o.status], bank_snapshot: JSON.parse(o.bank_snapshot || '{}') },
    items: items.results, history: history.results.map(h => ({ ...h, label: STATUS_LABEL[h.to_status] })), notes: notes.results,
    submissions: subs.results.map(s => ({ ...s, receipts: canReceipts ? receipts.results.filter(r => r.submission_id === s.id) : [], receipt_count: receipts.results.filter(r => r.submission_id === s.id && !r.deleted_at).length })),
    actions: {
      confirm_payment: user.perms.has('payments.verify') && ['pending_payment', 'payment_review'].includes(o.status),
      reject_payment: user.perms.has('payments.verify') && o.status === 'payment_review',
      next: NEXT_STATUS[o.status] || [],
      cancel: !['cancelled', 'completed'].includes(o.status) && (['new', 'pending_payment', 'payment_review'].includes(o.status) || user.perms.has('orders.cancel_paid')),
      restock_option: ['paid', 'preparing', 'shipped'].includes(o.status) && o.stock_state === 'committed',
    },
  });
}

export async function orderAction(env, user, id, action, request, ip) {
  const body = await readJson(request);
  if (action === 'confirm-payment') { requirePerm(user, 'payments.verify'); return json(await confirmPayment(env, user, id, body, ip)); }
  if (action === 'reject-payment') { requirePerm(user, 'payments.verify'); return json(await rejectPayment(env, user, id, body, ip)); }
  if (action === 'status') { requirePerm(user, 'orders.manage'); return json(await advanceStatus(env, user, id, body, ip)); }
  if (action === 'cancel') { requirePerm(user, 'orders.manage'); return json(await cancelOrder(env, user, id, body, ip)); }
  if (action === 'notes') {
    requirePerm(user, 'orders.manage');
    const text = str(body.body, { field: 'body', required: true, max: 2000 });
    const o = await env.DB.prepare(`SELECT reference FROM orders WHERE id = ?`).bind(id).first();
    if (!o) throw new HttpError(404, 'not_found');
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO order_notes (order_id, admin_id, body) VALUES (?, ?, ?)`).bind(id, user.id, text),
      auditStmt(env, { adminId: user.id, action: 'order.note', entityType: 'order', entityId: o.reference, ip }),
    ]);
    return json({ ok: true }, 201);
  }
  throw new HttpError(404, 'not_found');
}

export async function exportCsv(env, user, url) {
  requirePerm(user, 'orders.export');
  const status = url.searchParams.get('status');
  const args = [], w = status && STATUS_LABEL[status] ? (args.push(status), 'WHERE o.status = ?') : '';
  const { results } = await env.DB.prepare(`SELECT o.*, (SELECT group_concat(product_name || ' ' || size_label || ' ' || flavor || ' x' || quantity, ' / ') FROM order_items WHERE order_id = o.id) AS lines
    FROM orders o ${w} ORDER BY o.id DESC LIMIT 5000`).bind(...args).all();
  const head = ['Дугаар', 'Огноо', 'Нэр', 'Утас', 'Имэйл', 'Хот/аймаг', 'Дүүрэг', 'Хороо', 'Хаяг', 'Тайлбар', 'Хүргэлт', 'Бараа', 'Барааны дүн', 'Хүргэлтийн төлбөр', 'Нийт', 'Төлөв', 'Төлбөр'];
  const rows = results.map(o => [o.reference, o.created_at, o.customer_name, o.phone, o.email, o.city, o.district, o.khoroo, o.address, o.customer_note,
    o.delivery_method === 'pickup' ? 'Өөрөө авах' : o.delivery_zone_name, o.lines, o.subtotal_mnt, o.delivery_fee_mnt, o.total_mnt, STATUS_LABEL[o.status], o.payment_status]);
  await auditStmt(env, { adminId: user.id, action: 'orders.export', details: { rows: rows.length, status: status || 'all' } }).run();
  const body = '\uFEFF' + [head, ...rows].map(r => r.map(csvCell).join(',')).join('\r\n');
  return new Response(body, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="BSS-orders-${nowIso().slice(0, 10)}.csv"`,
    'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
}

export async function getReceipt(env, user, id, ip) {
  requirePerm(user, 'receipts.view');
  const r = await env.DB.prepare(`SELECT r.*, o.reference FROM payment_receipts r JOIN orders o ON o.id = r.order_id WHERE r.id = ?`).bind(id).first();
  if (!r || r.deleted_at) throw new HttpError(404, 'not_found');
  const body = await getReceiptBody(env, r.r2_key);
  if (!body) throw new HttpError(404, 'not_found');
  await auditStmt(env, { adminId: user.id, action: 'receipt.view', entityType: 'order', entityId: r.reference, details: { receipt: id }, ip }).run();
  const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' }[r.content_type];
  return new Response(body, { headers: {
    'Content-Type': r.content_type, 'Content-Disposition': `inline; filename="${r.reference}-receipt-${r.id}.${ext}"`,
    'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
    'Cross-Origin-Resource-Policy': 'same-origin', 'Referrer-Policy': 'no-referrer' } });
}

export async function deleteReceipt(env, user, id, request, ip) {
  requirePerm(user, 'receipts.delete');
  const body = await readJson(request);
  const reason = str(body.reason, { field: 'reason', required: true, min: 3, max: 200 });
  const r = await env.DB.prepare(`SELECT r.*, o.reference FROM payment_receipts r JOIN orders o ON o.id = r.order_id WHERE r.id = ? AND r.deleted_at IS NULL`).bind(id).first();
  if (!r) throw new HttpError(404, 'not_found');
  await deleteReceiptBody(env, r.r2_key);
  await env.DB.batch([
    env.DB.prepare(`UPDATE payment_receipts SET deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), deleted_reason = ? WHERE id = ?`).bind(reason, id),
    auditStmt(env, { adminId: user.id, action: 'receipt.delete', entityType: 'order', entityId: r.reference, details: { receipt: id, reason }, ip }),
  ]);
  return json({ ok: true });
}

// ---------- products ----------
export async function listProducts(env, user) {
  requirePerm(user, 'products.view');
  const c = await loadCatalog(env, { includeArchived: true });
  const settings = await getSettings(env, ['ordering']);
  const cats = await env.DB.prepare(`SELECT id, slug, name FROM categories ORDER BY sort, id`).all();
  return json({ categories: cats.results, products: c.products.map(p => ({ ...p,
    images: c.images.filter(i => i.product_id === p.id).map(i => ({ ...i, url: i.storage === 'r2' ? 'media/' + i.path : i.path })),
    variants: c.variants.filter(v => v.product_id === p.id).map(v => ({ ...v, ...availabilityOf(v, settings.ordering.max_qty_per_item) })) })) });
}

function productFields(b, partial = false) {
  const out = {};
  const f = (k, fn) => { if (!partial || b[k] !== undefined) out[k] = fn(b[k]); };
  f('brand', v => str(v, { field: 'brand', required: true, max: 80 }));
  f('name', v => str(v, { field: 'name', required: true, max: 120 }));
  f('description', v => str(v, { field: 'description', max: 4000 }));
  f('spec_note', v => str(v, { field: 'spec_note', max: 1000 }));
  f('usage_note', v => str(v, { field: 'usage_note', max: 1000 }));
  f('source_url', v => str(v, { field: 'source_url', max: 300, pattern: /^https:\/\/[^\s"'<>]+$/ }) || null);
  f('featured', v => bool(v) ? 1 : 0);
  f('sort', v => int(v ?? 0, { field: 'sort', min: -1000, max: 1000 }) ?? 0);
  return out;
}

function variantFields(b, partial = false) {
  const out = {};
  const f = (k, fn) => { if (!partial || b[k] !== undefined) out[k] = fn(b[k]); };
  f('flavor', v => str(v, { field: 'flavor', max: 80 }));
  f('size_label', v => str(v, { field: 'size_label', required: true, max: 40 }));
  f('net_weight_g', v => int(v, { field: 'net_weight_g', min: 1, max: 100000, nullable: true }));
  f('servings', v => int(v, { field: 'servings', min: 1, max: 10000, nullable: true }));
  f('protein_g_per_serving', v => num(v, { field: 'protein_g_per_serving', min: 0.1, max: 500 }));
  f('price_mnt', v => int(v, { field: 'price_mnt', min: 1, max: 100000000, required: true }));
  f('spec_status', v => { if (!['advertised', 'owner_confirmed'].includes(v)) throw new HttpError(400, 'invalid_field', 'spec_status', { field: 'spec_status' }); return v; });
  f('availability_mode', v => { if (!['stock', 'preorder', 'unavailable'].includes(v)) throw new HttpError(400, 'invalid_field', 'availability_mode', { field: 'availability_mode' }); return v; });
  f('active', v => bool(v) ? 1 : 0);
  return out;
}

async function categoryId(env, name) {
  const n = str(name, { field: 'category', required: true, max: 80 });
  const found = await env.DB.prepare(`SELECT id FROM categories WHERE name = ?`).bind(n).first();
  if (found) return found.id;
  const slug = 'c-' + crypto.randomUUID().slice(0, 8);
  const r = await env.DB.prepare(`INSERT INTO categories (slug, name) VALUES (?, ?) RETURNING id`).bind(slug, n).first();
  return r.id;
}

const slugify = s => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'product';

export async function createProduct(env, user, request, ip) {
  requirePerm(user, 'products.manage');
  const b = await readJson(request);
  const p = productFields(b);
  const v = variantFields({ spec_status: 'advertised', availability_mode: 'stock', active: true, ...(b.variant || {}) });
  const sku = str(b.variant?.sku, { field: 'sku', required: true, max: 60, pattern: /^[A-Za-z0-9_-]+$/ });
  const cat = await categoryId(env, b.category);
  const slug = slugify(p.name) + '-' + crypto.randomUUID().slice(0, 4);
  const row = await env.DB.prepare(`INSERT INTO products (slug, brand, name, category_id, description, spec_note, usage_note, source_url, featured, sort)
    VALUES (?,?,?,?,?,?,?,?,?,?) RETURNING id`).bind(slug, p.brand, p.name, cat, p.description, p.spec_note, p.usage_note, p.source_url, p.featured, p.sort).first();
  try {
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO product_variants (product_id, sku, flavor, size_label, net_weight_g, servings, protein_g_per_serving, price_mnt, spec_status, availability_mode, active)
        VALUES (?,?,?,?,?,?,?,?,?,?,?)`).bind(row.id, sku, v.flavor, v.size_label, v.net_weight_g, v.servings, v.protein_g_per_serving, v.price_mnt, v.spec_status, v.availability_mode, v.active),
      env.DB.prepare(`INSERT INTO inventory (variant_id) SELECT id FROM product_variants WHERE sku = ?`).bind(sku),
      auditStmt(env, { adminId: user.id, action: 'product.create', entityType: 'product', entityId: row.id, details: { name: p.name, sku, price: v.price_mnt }, ip }),
    ]);
  } catch (e) {
    await env.DB.prepare(`DELETE FROM products WHERE id = ?`).bind(row.id).run();
    if (/UNIQUE/.test(String(e.message))) throw new HttpError(409, 'sku_exists', 'Ийм SKU аль хэдийн бүртгэлтэй.');
    throw e;
  }
  return json({ id: row.id }, 201);
}

export async function updateProduct(env, user, id, request, ip) {
  requirePerm(user, 'products.manage');
  const b = await readJson(request);
  const before = await env.DB.prepare(`SELECT * FROM products WHERE id = ?`).bind(id).first();
  if (!before) throw new HttpError(404, 'not_found');
  const p = productFields(b, true);
  if (b.category !== undefined) p.category_id = await categoryId(env, b.category);
  if (b.status !== undefined) { if (!['active', 'archived'].includes(b.status)) throw new HttpError(400, 'invalid_field'); p.status = b.status; }
  const stmts = [];
  const keys = Object.keys(p);
  if (keys.length) stmts.push(env.DB.prepare(`UPDATE products SET ${keys.map(k => k + ' = ?').join(', ')}, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`).bind(...keys.map(k => p[k]), id));
  const changes = { product: p };
  for (const vb of Array.isArray(b.variants) ? b.variants : []) {
    const vid = int(vb.id, { field: 'variant.id', min: 1, required: true });
    const old = await env.DB.prepare(`SELECT * FROM product_variants WHERE id = ? AND product_id = ?`).bind(vid, id).first();
    if (!old) throw new HttpError(404, 'variant_not_found');
    const v = variantFields(vb, true);
    const vk = Object.keys(v);
    if (!vk.length) continue;
    stmts.push(env.DB.prepare(`UPDATE product_variants SET ${vk.map(k => k + ' = ?').join(', ')}, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`).bind(...vk.map(k => v[k]), vid));
    changes['variant_' + vid] = Object.fromEntries(vk.map(k => [k, { from: old[k], to: v[k] }]).filter(([, x]) => x.from !== x.to));
  }
  if (!stmts.length) return json({ ok: true });
  stmts.push(auditStmt(env, { adminId: user.id, action: b.status === 'archived' ? 'product.archive' : 'product.update', entityType: 'product', entityId: id, details: changes, ip }));
  await env.DB.batch(stmts);
  return json({ ok: true });
}

export async function addVariant(env, user, productId, request, ip) {
  requirePerm(user, 'products.manage');
  const b = await readJson(request);
  const prod = await env.DB.prepare(`SELECT id FROM products WHERE id = ?`).bind(productId).first();
  if (!prod) throw new HttpError(404, 'not_found');
  const v = variantFields({ spec_status: 'advertised', availability_mode: 'stock', active: true, ...b });
  const sku = str(b.sku, { field: 'sku', required: true, max: 60, pattern: /^[A-Za-z0-9_-]+$/ });
  try {
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO product_variants (product_id, sku, flavor, size_label, net_weight_g, servings, protein_g_per_serving, price_mnt, spec_status, availability_mode, active)
        VALUES (?,?,?,?,?,?,?,?,?,?,?)`).bind(productId, sku, v.flavor, v.size_label, v.net_weight_g, v.servings, v.protein_g_per_serving, v.price_mnt, v.spec_status, v.availability_mode, v.active),
      env.DB.prepare(`INSERT INTO inventory (variant_id) SELECT id FROM product_variants WHERE sku = ?`).bind(sku),
      auditStmt(env, { adminId: user.id, action: 'variant.create', entityType: 'product', entityId: productId, details: { sku, price: v.price_mnt }, ip }),
    ]);
  } catch (e) { if (/UNIQUE/.test(String(e.message))) throw new HttpError(409, 'sku_exists', 'Ийм SKU аль хэдийн бүртгэлтэй.'); throw e; }
  return json({ ok: true }, 201);
}

export async function uploadProductImage(env, user, productId, request, ip) {
  requirePerm(user, 'products.manage');
  if (!mediaEnabled(env)) throw new HttpError(503, 'media_disabled', 'Зураг байршуулах сан (R2) холбогдоогүй байна. Барааны зургийг public/assets хавтсаар солино.');
  const prod = await env.DB.prepare(`SELECT id FROM products WHERE id = ?`).bind(productId).first();
  if (!prod) throw new HttpError(404, 'not_found');
  if (Number(request.headers.get('Content-Length') || 0) > 6 * 1024 * 1024) throw new HttpError(413, 'file_too_large', 'Зураг 5 МБ-аас ихгүй байна.');
  const form = await request.formData();
  const file = form.get('image');
  if (!file || typeof file !== 'object' || !file.size) throw new HttpError(400, 'file_required');
  if (file.size > 5 * 1024 * 1024) throw new HttpError(413, 'file_too_large', 'Зураг 5 МБ-аас ихгүй байна.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const kind = sniffType(bytes);
  if (!kind || kind.type === 'application/pdf') throw new HttpError(415, 'invalid_file_type', 'JPG, PNG эсвэл WebP зураг оруулна уу.');
  const role = form.get('role') === 'primary' ? 'primary' : 'gallery';
  const alt = str(form.get('alt'), { field: 'alt', max: 200 });
  const key = `products/${productId}/${crypto.randomUUID()}.${kind.ext}`;
  await env.MEDIA.put(key, bytes, { httpMetadata: { contentType: kind.type, cacheControl: 'public, max-age=31536000, immutable' } });
  const stmts = [];
  if (role === 'primary') stmts.push(env.DB.prepare(`UPDATE product_images SET role = 'gallery', sort = sort + 1 WHERE product_id = ? AND role = 'primary'`).bind(productId));
  stmts.push(env.DB.prepare(`INSERT INTO product_images (product_id, storage, path, alt, role, sort) VALUES (?, 'r2', ?, ?, ?, ?)`).bind(productId, key, alt, role, role === 'primary' ? 0 : 50));
  stmts.push(auditStmt(env, { adminId: user.id, action: 'product.image_upload', entityType: 'product', entityId: productId, details: { key, role }, ip }));
  await env.DB.batch(stmts);
  return json({ ok: true }, 201);
}

export async function deleteProductImage(env, user, imageId, ip) {
  requirePerm(user, 'products.manage');
  const img = await env.DB.prepare(`SELECT * FROM product_images WHERE id = ?`).bind(imageId).first();
  if (!img) throw new HttpError(404, 'not_found');
  if (img.storage === 'r2' && env.MEDIA) await env.MEDIA.delete(img.path);
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM product_images WHERE id = ?`).bind(imageId),
    auditStmt(env, { adminId: user.id, action: 'product.image_delete', entityType: 'product', entityId: img.product_id, details: { path: img.path }, ip }),
  ]);
  return json({ ok: true });
}

// ---------- inventory ----------
export async function adjustInventory(env, user, variantId, request, ip) {
  requirePerm(user, 'inventory.manage');
  const b = await readJson(request);
  const op = str(b.op, { field: 'op', required: true, max: 20 });
  const reason = str(b.reason, { field: 'reason', required: true, min: 3, max: 300 });
  const inv = await env.DB.prepare(`SELECT i.*, v.sku FROM inventory i JOIN product_variants v ON v.id = i.variant_id WHERE i.variant_id = ?`).bind(variantId).first();
  if (!inv) throw new HttpError(404, 'not_found');
  const stmts = [];
  if (op === 'set' || op === 'increase' || op === 'decrease') {
    const qty = int(b.qty, { field: 'qty', min: op === 'set' ? 0 : 1, max: 1000000, required: true });
    const target = op === 'set' ? qty : op === 'increase' ? inv.on_hand + qty : inv.on_hand - qty;
    if (target < inv.reserved) throw new HttpError(409, 'below_reserved', `Захиалгад нөөцлөгдсөн ${inv.reserved} ширхэгээс бага болгох боломжгүй.`);
    const delta = target - inv.on_hand;
    // optimistic concurrency on on_hand; CHECK constraints still forbid negatives
    stmts.push(env.DB.prepare(`UPDATE inventory SET on_hand = ?1, confirmed = 1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE variant_id = ?2 AND on_hand = ?3`).bind(target, variantId, inv.on_hand));
    stmts.push(env.DB.prepare(`INSERT INTO inventory_movements (variant_id, kind, on_hand_change, reason, admin_id) SELECT ?1, ?2, ?3, ?4, ?5 WHERE (SELECT on_hand FROM inventory WHERE variant_id = ?1) = ?6`)
      .bind(variantId, op, delta, reason, user.id, target));
  } else if (op === 'threshold') {
    const t = int(b.low_stock_threshold, { field: 'low_stock_threshold', min: 0, max: 100000, required: true });
    stmts.push(env.DB.prepare(`UPDATE inventory SET low_stock_threshold = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE variant_id = ?`).bind(t, variantId));
  } else throw new HttpError(400, 'invalid_op');
  stmts.push(auditStmt(env, { adminId: user.id, action: 'inventory.' + op, entityType: 'variant', entityId: inv.sku, details: { before: inv.on_hand, qty: b.qty, threshold: b.low_stock_threshold, reason }, ip }));
  const res = await env.DB.batch(stmts);
  if (!res[0].meta.changes) throw new HttpError(409, 'conflict', 'Үлдэгдэл зэрэг өөрчлөгдсөн байна. Хуудсаа шинэчилнэ үү.');
  return json({ ok: true });
}

export async function movements(env, user, url) {
  requirePerm(user, 'inventory.view');
  const vid = Number(url.searchParams.get('variant')) || null;
  const { results } = await env.DB.prepare(`SELECT m.*, v.sku, o.reference, u.display_name AS admin_name FROM inventory_movements m JOIN product_variants v ON v.id = m.variant_id
    LEFT JOIN orders o ON o.id = m.order_id LEFT JOIN admin_users u ON u.id = m.admin_id ${vid ? 'WHERE m.variant_id = ?' : ''} ORDER BY m.id DESC LIMIT 200`).bind(...(vid ? [vid] : [])).all();
  return json({ movements: results });
}

// ---------- settings ----------
export async function getAllSettings(env, user) {
  requirePerm(user, 'settings.view');
  const s = await getSettings(env);
  const zones = await env.DB.prepare(`SELECT * FROM delivery_zones ORDER BY sort, id`).all();
  return json({ settings: s, zones: zones.results, checklist: await launchChecklist(env, s) });
}

const SETTING_VALIDATORS = {
  contact: b => ({ phone: str(b.phone, { field: 'phone', required: true, pattern: PHONE }), instagram: str(b.instagram, { field: 'instagram', max: 60, pattern: /^[A-Za-z0-9._]+$/ }),
    email: str(b.email, { field: 'email', max: 254, pattern: EMAIL }), confirmed: bool(b.confirmed) }),
  homepage: b => ({ kicker: str(b.kicker, { field: 'kicker', max: 60 }), title: str(b.title, { field: 'title', required: true, max: 40 }), line: str(b.line, { field: 'line', max: 40 }),
    subtitle: str(b.subtitle, { field: 'subtitle', max: 140 }), promo: str(b.promo, { field: 'promo', max: 140 }), soldout_note: str(b.soldout_note, { field: 'soldout_note', max: 60 }) }),
  policies: b => ({ privacy: str(b.privacy, { field: 'privacy', max: 8000 }), returns: str(b.returns, { field: 'returns', max: 8000 }), delivery: str(b.delivery, { field: 'delivery', max: 4000 }) }),
  pickup: b => ({ enabled: bool(b.enabled), details: str(b.details, { field: 'details', max: 500 }) }),
  ordering: (b, old) => ({ ...old,
    reservation_hours: int(b.reservation_hours, { field: 'reservation_hours', min: 1, max: 336, required: true }),
    reservation_confirmed: bool(b.reservation_confirmed),
    max_qty_per_item: int(b.max_qty_per_item, { field: 'max_qty_per_item', min: 1, max: 100, required: true }),
    receipt_max_mb: int(b.receipt_max_mb, { field: 'receipt_max_mb', min: 1, max: 20, required: true }),
    receipt_retention_days: int(b.receipt_retention_days ?? 0, { field: 'receipt_retention_days', min: 0, max: 3650 }) ?? 0 }),
  launch: b => ({ media_rights_confirmed: bool(b.media_rights_confirmed) }),
};

export async function putSetting(env, user, key, request, ip) {
  requirePerm(user, 'settings.manage');
  const b = await readJson(request, 64 * 1024);
  const all = await getSettings(env);
  if (key === 'bank') {
    requirePerm(user, 'bank.manage');
    if (!(await verifyPassword(env, user.id, b.password))) throw new HttpError(403, 'invalid_password', 'Банкны мэдээлэл өөрчлөхөд нууц үгээ дахин оруулна уу.');
    const value = { bank_name: str(b.bank_name, { field: 'bank_name', max: 80 }), account_holder: str(b.account_holder, { field: 'account_holder', max: 120 }),
      account_number: str(b.account_number, { field: 'account_number', max: 40, pattern: /^(MN|mn)?[0-9 -]+$/ }), instructions: str(b.instructions, { field: 'instructions', max: 600 }) };
    const ordering = { ...all.ordering, live: false };
    await env.DB.batch([
      settingStmt(env, 'bank', value, user.id),
      settingStmt(env, 'ordering', ordering, user.id), // any bank change pauses live ordering until the owner re-activates
      auditStmt(env, { adminId: user.id, action: 'settings.bank', entityType: 'settings', entityId: 'bank',
        details: { before: { bank_name: all.bank.bank_name, account_tail: all.bank.account_number.slice(-4) }, after: { bank_name: value.bank_name, account_tail: value.account_number.slice(-4) }, live_paused: !!all.ordering.live }, ip }),
    ]);
    return json({ ok: true, ordering_paused: !!all.ordering.live });
  }
  const v = SETTING_VALIDATORS[key];
  if (!v) throw new HttpError(404, 'not_found');
  const value = v(b, all[key]);
  await env.DB.batch([settingStmt(env, key, value, user.id), auditStmt(env, { adminId: user.id, action: 'settings.' + key, entityType: 'settings', entityId: key, details: value, ip })]);
  return json({ ok: true });
}

export async function setOrderingLive(env, user, request, ip) {
  requirePerm(user, 'ordering.activate');
  const b = await readJson(request);
  const all = await getSettings(env);
  const live = bool(b.live);
  if (live) {
    if (!(await verifyPassword(env, user.id, b.password))) throw new HttpError(403, 'invalid_password', 'Нууц үгээ дахин оруулна уу.');
    if (b.confirm !== 'ИДЭВХЖҮҮЛЭХ') throw new HttpError(400, 'confirm_required', 'Баталгаажуулах үгийг яг бичнэ үү.');
    const c = await launchChecklist(env, all);
    if (!c.ready) throw new HttpError(409, 'checklist_incomplete', 'Шаардлагатай тохиргоо дутуу байна.', { items: c.items.filter(i => !i.ok).map(i => i.label) });
  }
  const ordering = { ...all.ordering, live, activated_at: live ? nowIso() : all.ordering.activated_at, activated_by: live ? user.id : all.ordering.activated_by };
  await env.DB.batch([settingStmt(env, 'ordering', ordering, user.id),
    auditStmt(env, { adminId: user.id, action: live ? 'ordering.activate' : 'ordering.deactivate', entityType: 'settings', entityId: 'ordering', ip })]);
  return json({ ok: true, live });
}

export async function upsertZone(env, user, id, request, ip) {
  requirePerm(user, 'settings.manage');
  const b = await readJson(request);
  const v = { name: str(b.name, { field: 'name', required: true, max: 120 }), fee_mnt: int(b.fee_mnt, { field: 'fee_mnt', min: 0, max: 10000000, required: true }),
    eta_text: str(b.eta_text, { field: 'eta_text', max: 200 }), active: bool(b.active) ? 1 : 0, sort: int(b.sort ?? 0, { field: 'sort', min: -1000, max: 1000 }) ?? 0 };
  const stmt = id
    ? env.DB.prepare(`UPDATE delivery_zones SET name = ?, fee_mnt = ?, eta_text = ?, active = ?, sort = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`).bind(v.name, v.fee_mnt, v.eta_text, v.active, v.sort, id)
    : env.DB.prepare(`INSERT INTO delivery_zones (name, fee_mnt, eta_text, active, sort) VALUES (?,?,?,?,?)`).bind(v.name, v.fee_mnt, v.eta_text, v.active, v.sort);
  const res = await env.DB.batch([stmt, auditStmt(env, { adminId: user.id, action: id ? 'delivery.update' : 'delivery.create', entityType: 'delivery_zone', entityId: id || v.name, details: v, ip })]);
  if (!res[0].meta.changes) throw new HttpError(404, 'not_found');
  return json({ ok: true }, id ? 200 : 201);
}

// ---------- staff ----------
export async function listStaff(env, user) {
  requirePerm(user, 'staff.manage');
  const { results } = await env.DB.prepare(`SELECT u.id, u.username, u.display_name, r.code AS role, u.can_verify_payments, u.active, u.last_login_at, u.created_at, u.locked_until
    FROM admin_users u JOIN admin_roles r ON r.id = u.role_id ORDER BY u.id`).all();
  return json({ staff: results });
}

export async function createStaff(env, user, request, ip) {
  requirePerm(user, 'staff.manage');
  const b = await readJson(request);
  const username = str(b.username, { field: 'username', required: true, pattern: USERNAME, max: 40 });
  const display = str(b.display_name, { field: 'display_name', required: true, max: 80 });
  const role = b.role === 'owner' ? 1 : 2;
  validatePassword(b.password, username);
  if (!(await verifyPassword(env, user.id, b.owner_password))) throw new HttpError(403, 'invalid_password', 'Өөрийн нууц үгээ дахин оруулна уу.');
  const h = await hashPassword(b.password);
  try {
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO admin_users (username, display_name, password_hash, password_salt, password_iterations, role_id, can_verify_payments) VALUES (?,?,?,?,?,?,?)`)
        .bind(username, display, h.hash, h.salt, h.iterations, role, role === 1 || bool(b.can_verify_payments) ? 1 : 0),
      auditStmt(env, { adminId: user.id, action: 'staff.create', entityType: 'admin', entityId: username, details: { role: role === 1 ? 'owner' : 'sales', can_verify_payments: bool(b.can_verify_payments) }, ip }),
    ]);
  } catch (e) { if (/UNIQUE/.test(String(e.message))) throw new HttpError(409, 'username_taken', 'Энэ нэр бүртгэлтэй байна.'); throw e; }
  return json({ ok: true }, 201);
}

export async function updateStaff(env, user, id, request, ip) {
  requirePerm(user, 'staff.manage');
  const b = await readJson(request);
  if (!(await verifyPassword(env, user.id, b.owner_password))) throw new HttpError(403, 'invalid_password', 'Өөрийн нууц үгээ дахин оруулна уу.');
  const target = await env.DB.prepare(`SELECT u.*, r.code AS role FROM admin_users u JOIN admin_roles r ON r.id = u.role_id WHERE u.id = ?`).bind(id).first();
  if (!target) throw new HttpError(404, 'not_found');
  const sets = [], args = [], details = {};
  if (b.active !== undefined) { sets.push('active = ?'); args.push(bool(b.active) ? 1 : 0); details.active = bool(b.active); }
  if (b.can_verify_payments !== undefined) { sets.push('can_verify_payments = ?'); args.push(bool(b.can_verify_payments) ? 1 : 0); details.can_verify_payments = bool(b.can_verify_payments); }
  if (b.role !== undefined) { sets.push('role_id = ?'); args.push(b.role === 'owner' ? 1 : 2); details.role = b.role === 'owner' ? 'owner' : 'sales'; }
  if (b.password) { validatePassword(b.password, target.username); const h = await hashPassword(b.password); sets.push('password_hash = ?', 'password_salt = ?', 'password_iterations = ?', 'failed_attempts = 0', 'locked_until = NULL'); args.push(h.hash, h.salt, h.iterations); details.password_reset = true; }
  if (!sets.length) return json({ ok: true });
  const demoting = target.role === 'owner' && (details.active === false || details.role === 'sales');
  if (demoting) {
    const owners = await env.DB.prepare(`SELECT COUNT(*) AS n FROM admin_users WHERE role_id = 1 AND active = 1`).first();
    if (owners.n <= 1) throw new HttpError(409, 'last_owner', 'Сүүлчийн идэвхтэй эзний эрхийг хасах боломжгүй.');
  }
  await env.DB.batch([
    env.DB.prepare(`UPDATE admin_users SET ${sets.join(', ')}, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`).bind(...args, id),
    env.DB.prepare(`UPDATE admin_sessions SET revoked_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE admin_id = ? AND revoked_at IS NULL AND ?`).bind(id, details.active === false || details.password_reset || details.role ? 1 : 0),
    auditStmt(env, { adminId: user.id, action: 'staff.update', entityType: 'admin', entityId: target.username, details, ip }),
  ]);
  return json({ ok: true });
}

export async function auditLog(env, user, url) {
  requirePerm(user, 'audit.view');
  const before = Number(url.searchParams.get('before')) || 1e15;
  const { results } = await env.DB.prepare(`SELECT a.id, a.action, a.entity_type, a.entity_id, a.details, a.created_at, u.display_name AS admin_name
    FROM audit_logs a LEFT JOIN admin_users u ON u.id = a.admin_id WHERE a.id < ? ORDER BY a.id DESC LIMIT 100`).bind(before).all();
  return json({ entries: results });
}

export { changeOwnPassword };
