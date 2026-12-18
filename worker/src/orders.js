// Orders: creation with atomic stock reservation, customer access, payment submissions,
// server-side status transitions and reservation expiry.
import { HttpError, str, int, bool, PHONE, EMAIL, IDEMPOTENCY, nowIso, addHours, b64url, hmac, safeEqual,
  sha256hex, orderReference, requireSecret, readJson, json, enforceRate, ipHash, sniffType, randomToken, auditStmt } from './util.js';
import { getSettings, assertOrderingOpen } from './settings.js';
import { D1_RECEIPT_MAX, newReceiptKey, putReceipt, deleteReceiptBody, receiptStore } from './storage.js';
import { parseItems, quote } from './catalog.js';
import { queueNotification } from './notify.js';

export const STATUS_LABEL = {
  new: 'Шинэ захиалга', pending_payment: 'Төлбөр хүлээгдэж буй', payment_review: 'Төлбөр шалгаж буй', paid: 'Төлбөр баталгаажсан',
  preparing: 'Бэлтгэж буй', shipped: 'Хүргэлтэд гарсан', completed: 'Дууссан', cancelled: 'Цуцлагдсан',
};
// Allowed manual transitions after payment. Payment confirmation / rejection and cancellation have their own endpoints.
export const NEXT_STATUS = { paid: ['preparing'], preparing: ['shipped'], shipped: ['completed'] };
const UNPAID = ['new', 'pending_payment', 'payment_review'];

export async function orderToken(env, reference, nonce) {
  return b64url(await hmac(requireSecret(env, 'TOKEN_SECRET'), `order:${reference}:${nonce}`));
}

async function loadOrderForCustomer(env, request, reference) {
  if (!/^BSS-[0-9A-Z]{4}-[0-9A-Z]{4}$/.test(reference)) throw new HttpError(404, 'not_found');
  const token = request.headers.get('X-Order-Token') || '';
  const order = await env.DB.prepare(`SELECT * FROM orders WHERE reference = ?`).bind(reference).first();
  // Same response for "no such order" and "wrong token" so references cannot be probed.
  const expected = order ? await orderToken(env, reference, order.token_nonce) : await orderToken(env, reference, 'x');
  if (!order || !token || !safeEqual(token, expected)) throw new HttpError(404, 'not_found', 'Захиалга олдсонгүй эсвэл холбоос буруу байна.');
  return order;
}

function validateCustomer(c = {}, delivery = {}) {
  const method = delivery.method === 'pickup' ? 'pickup' : 'delivery';
  const out = {
    name: str(c.name, { field: 'name', required: true, min: 2, max: 80 }),
    phone: str(String(c.phone ?? '').replace(/[\s-]/g, ''), { field: 'phone', required: true, pattern: PHONE }),
    email: str(c.email, { field: 'email', max: 254, pattern: EMAIL }) || null,
    city: str(c.city, { field: 'city', required: method === 'delivery', max: 60 }),
    district: str(c.district, { field: 'district', required: method === 'delivery', max: 60 }),
    khoroo: str(c.khoroo, { field: 'khoroo', required: method === 'delivery', max: 40 }),
    address: str(c.address, { field: 'address', required: method === 'delivery', min: 5, max: 300 }),
    note: str(c.note, { field: 'note', max: 500 }),
  };
  if (method === 'pickup' && !out.city) out.city = 'Өөрөө авах';
  return out;
}

export async function createOrder(env, request, ctx) {
  const ip = await ipHash(env, request);
  await enforceRate(env, 'order:' + ip, Number(env.ORDER_RATE_PER_HOUR || 12), 3600);
  const key = request.headers.get('Idempotency-Key') || '';
  if (!IDEMPOTENCY.test(key)) throw new HttpError(400, 'idempotency_key_required');
  const body = await readJson(request);
  const settings = await getSettings(env);
  await assertOrderingOpen(env, settings);
  await expireReservations(env, 10); // free stock held by abandoned orders before quoting

  const items = parseItems(body.items, settings.ordering.max_qty_per_item);
  const delivery = { method: body.delivery?.method === 'pickup' ? 'pickup' : 'delivery', zone_id: body.delivery?.zone_id ?? null };
  const customer = validateCustomer(body.customer, delivery);
  if (body.privacy_accepted !== true) throw new HttpError(400, 'privacy_required', 'Нууцлалын мэдэгдэлтэй танилцсанаа баталгаажуулна уу.');
  const requestHash = await sha256hex(JSON.stringify({ items: [...items].sort((a, b) => a.sku.localeCompare(b.sku)), delivery, customer }));

  const replay = await env.DB.prepare(`SELECT reference, token_nonce, request_hash, total_mnt, status FROM orders WHERE idempotency_key = ?`).bind(key).first();
  if (replay) return replayResponse(env, replay, requestHash);

  const q = await quote(env, items, delivery, settings);
  if (q.issues.length) return json({ error: 'cart_changed', message: 'Сагсны бараа эсвэл үлдэгдэл өөрчлөгдсөн байна.', quote: publicQuote(q) }, 409);
  if (!Number.isInteger(body.expected_total) || body.expected_total !== q.total_mnt)
    return json({ error: 'price_changed', message: 'Үнэ эсвэл хүргэлтийн төлбөр өөрчлөгдсөн байна. Шинэ дүнг шалгаад дахин баталгаажуулна уу.', quote: publicQuote(q) }, 409);

  const bank = settings.bank;
  const expires = addHours(Number(settings.ordering.reservation_hours) || 24);
  for (let attempt = 0; attempt < 3; attempt++) {
    const reference = orderReference(), nonce = randomToken(18);
    const tracked = q.lines.some(l => l.tracked);
    const stmts = [
      env.DB.prepare(`INSERT INTO customers (phone, name, email) VALUES (?1, ?2, ?3)
        ON CONFLICT(phone) DO UPDATE SET name = excluded.name, email = COALESCE(excluded.email, customers.email), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`)
        .bind(customer.phone, customer.name, customer.email),
      env.DB.prepare(`INSERT INTO orders (reference, token_nonce, idempotency_key, request_hash, customer_id, customer_name, phone, email, city, district, khoroo, address,
          customer_note, delivery_method, delivery_zone_id, delivery_zone_name, subtotal_mnt, delivery_fee_mnt, total_mnt, status, payment_status, stock_state,
          reservation_expires_at, bank_snapshot)
        VALUES (?1, ?2, ?3, ?4, (SELECT id FROM customers WHERE phone = ?5), ?6, ?5, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, 'pending_payment', 'unpaid', ?19, ?20, ?21)`)
        .bind(reference, nonce, key, requestHash, customer.phone, customer.name, customer.email, customer.city, customer.district, customer.khoroo, customer.address,
          customer.note, q.method, q.zone?.id ?? null, q.zone?.name ?? '', q.subtotal_mnt, q.delivery_fee_mnt, q.total_mnt, tracked ? 'reserved' : 'none', expires,
          JSON.stringify({ bank_name: bank.bank_name, account_holder: bank.account_holder, account_number: bank.account_number })),
    ];
    for (const l of q.lines) {
      stmts.push(env.DB.prepare(`INSERT INTO order_items (order_id, variant_id, sku, brand, product_name, flavor, size_label, unit_price_mnt, quantity, line_total_mnt, stock_tracked)
        VALUES ((SELECT id FROM orders WHERE reference = ?1), ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)`)
        .bind(reference, l.variant_id, l.sku, l.brand, l.name, l.flavor, l.size_label, l.unit_price_mnt, l.qty, l.line_total_mnt, l.tracked));
      if (l.tracked) {
        // Atomic reservation: CHECK(reserved <= on_hand) aborts the whole batch if stock ran out meanwhile.
        // Unconfirmed stock is forced to fail the same way.
        stmts.push(env.DB.prepare(`UPDATE inventory SET reserved = reserved + ?1 + CASE WHEN confirmed = 1 THEN 0 ELSE 1000000000 END,
            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE variant_id = ?2`).bind(l.qty, l.variant_id));
        stmts.push(env.DB.prepare(`INSERT INTO inventory_movements (variant_id, order_id, kind, reserved_change, reason)
            VALUES (?1, (SELECT id FROM orders WHERE reference = ?2), 'reserve', ?3, 'Захиалгад нөөцлөв')`).bind(l.variant_id, reference, l.qty));
      }
    }
    stmts.push(env.DB.prepare(`INSERT INTO order_status_history (order_id, from_status, to_status, actor_type, note)
      SELECT id, NULL, 'new', 'customer', '' FROM orders WHERE reference = ?1`).bind(reference));
    stmts.push(env.DB.prepare(`INSERT INTO order_status_history (order_id, from_status, to_status, actor_type, note)
      SELECT id, 'new', 'pending_payment', 'system', 'Банкны шилжүүлэг хүлээж байна' FROM orders WHERE reference = ?1`).bind(reference));
    stmts.push(...queueNotification(env, 'order.created', reference));
    try {
      await env.DB.batch(stmts);
    } catch (e) {
      const m = String(e?.message || e);
      if (/UNIQUE constraint failed: orders\.idempotency_key/.test(m)) {
        const again = await env.DB.prepare(`SELECT reference, token_nonce, request_hash, total_mnt, status FROM orders WHERE idempotency_key = ?`).bind(key).first();
        if (again) return replayResponse(env, again, requestHash);
      }
      if (/UNIQUE constraint failed: orders\.reference/.test(m)) continue;
      if (/CHECK constraint failed/.test(m)) {
        const fresh = await quote(env, items, delivery, settings);
        return json({ error: 'out_of_stock', message: 'Уучлаарай, сонгосон барааны үлдэгдэл саяхан дууссан байна.', quote: publicQuote(fresh) }, 409);
      }
      throw e;
    }
    ctx?.waitUntil?.(dispatchSafe(env));
    const token = await orderToken(env, reference, nonce);
    return json({ reference, token, total_mnt: q.total_mnt, status: 'pending_payment', reservation_expires_at: expires }, 201);
  }
  throw new HttpError(500, 'reference_collision');
}

async function dispatchSafe(env) {
  try { const { dispatchPending } = await import('./notify.js'); await dispatchPending(env); } catch { /* never affects orders */ }
}

async function replayResponse(env, row, requestHash) {
  if (row.request_hash !== requestHash) throw new HttpError(422, 'idempotency_conflict', 'Энэ хүсэлтийн түлхүүрийг өөр захиалгад ашигласан байна.');
  const token = await orderToken(env, row.reference, row.token_nonce);
  return json({ reference: row.reference, token, total_mnt: row.total_mnt, status: row.status, replayed: true }, 200);
}

export function publicQuote(q) {
  return {
    lines: q.lines.map(l => ({ sku: l.sku, name: l.name, brand: l.brand, flavor: l.flavor, size_label: l.size_label, unit_price_mnt: l.unit_price_mnt,
      qty: l.qty, line_total_mnt: l.line_total_mnt, availability: l.availability, max_qty: l.max_qty })),
    subtotal_mnt: q.subtotal_mnt, delivery_fee_mnt: q.delivery_fee_mnt, total_mnt: q.total_mnt, zone: q.zone, method: q.method, issues: q.issues,
  };
}

export async function quoteHandler(env, request) {
  const ip = await ipHash(env, request);
  await enforceRate(env, 'quote:' + ip, 120, 600);
  const body = await readJson(request);
  const settings = await getSettings(env);
  const items = parseItems(body.items, settings.ordering.max_qty_per_item);
  const q = await quote(env, items, body.delivery || null, settings);
  return json(publicQuote(q));
}

const mask = p => p ? p.slice(0, 2) + '****' + p.slice(-2) : '';

export async function getOrderForCustomer(env, request, reference) {
  const ip = await ipHash(env, request);
  await enforceRate(env, 'track:' + ip, 60, 600);
  const o = await loadOrderForCustomer(env, request, reference);
  const [items, history, subs, settings] = await Promise.all([
    env.DB.prepare(`SELECT product_name, brand, flavor, size_label, unit_price_mnt, quantity, line_total_mnt FROM order_items WHERE order_id = ? ORDER BY id`).bind(o.id).all(),
    env.DB.prepare(`SELECT to_status, created_at FROM order_status_history WHERE order_id = ? ORDER BY id`).bind(o.id).all(),
    env.DB.prepare(`SELECT s.status, s.created_at, (SELECT COUNT(*) FROM payment_receipts r WHERE r.submission_id = s.id AND r.deleted_at IS NULL) AS receipts
      FROM payment_submissions s WHERE s.order_id = ? ORDER BY s.id`).bind(o.id).all(),
    getSettings(env, ['bank', 'contact', 'ordering']),
  ]);
  const awaiting = o.status === 'pending_payment' || o.status === 'payment_review';
  return json({
    reference: o.reference, status: o.status, status_label: STATUS_LABEL[o.status], payment_status: o.payment_status, created_at: o.created_at,
    reservation_expires_at: o.status === 'pending_payment' ? o.reservation_expires_at : null,
    customer: { name: o.customer_name, phone: mask(o.phone) },
    delivery: { method: o.delivery_method, zone: o.delivery_zone_name, city: o.city, district: o.district, khoroo: o.khoroo, address: o.address },
    items: items.results, subtotal_mnt: o.subtotal_mnt, delivery_fee_mnt: o.delivery_fee_mnt, total_mnt: o.total_mnt,
    timeline: history.results.map(h => ({ status: h.to_status, label: STATUS_LABEL[h.to_status], at: h.created_at })),
    submissions: subs.results,
    payment: awaiting ? { bank_name: settings.bank.bank_name, account_holder: settings.bank.account_holder, account_number: settings.bank.account_number,
      instructions: settings.bank.instructions, amount_mnt: o.total_mnt, payment_reference: o.reference } : null,
    can_submit_payment: o.status === 'pending_payment' || o.status === 'payment_review',
    receipt_max_mb: receiptStore(env) === 'd1' ? Math.min(1, Number(settings.ordering.receipt_max_mb) || 1) : settings.ordering.receipt_max_mb,
    receipt_store: receiptStore(env),
    support_phone: settings.contact.phone,
    cancel_reason: o.status === 'cancelled' ? (o.cancel_reason || '') : null,
  });
}

export async function submitPayment(env, request, reference) {
  const ip = await ipHash(env, request);
  await enforceRate(env, 'pay:' + ip, 20, 3600);
  const o = await loadOrderForCustomer(env, request, reference);
  await enforceRate(env, 'pay-order:' + o.id, 10, 3600);
  if (!['pending_payment', 'payment_review'].includes(o.status)) throw new HttpError(409, 'invalid_state', 'Энэ захиалгад төлбөрийн мэдэгдэл илгээх боломжгүй.');
  const settings = await getSettings(env, ['ordering']);
  const d1 = receiptStore(env) === 'd1';
  const maxBytes = Math.min(d1 ? D1_RECEIPT_MAX : Infinity, Math.max(1, Math.min(20, Number(settings.ordering.receipt_max_mb) || 8)) * 1024 * 1024);
  const maxLabel = maxBytes >= 1048576 ? `${Math.round(maxBytes / 1048576)} МБ` : `${Math.round(maxBytes / 1024)} КБ`;
  const len = Number(request.headers.get('Content-Length') || 0);
  if (len > maxBytes + 64 * 1024) throw new HttpError(413, 'file_too_large', `Файлын хэмжээ ${maxLabel}-аас ихгүй байна.`);
  if (!(request.headers.get('Content-Type') || '').startsWith('multipart/form-data')) throw new HttpError(415, 'multipart_required');
  let form; try { form = await request.formData(); } catch { throw new HttpError(400, 'invalid_form'); }
  const key = str(form.get('idempotency_key'), { field: 'idempotency_key', required: true, pattern: IDEMPOTENCY, max: 80 });
  const existing = await env.DB.prepare(`SELECT id, status FROM payment_submissions WHERE order_id = ? AND idempotency_key = ?`).bind(o.id, key).first();
  if (existing) return json({ ok: true, replayed: true, status: 'payment_review' });
  const payer = str(form.get('payer_name'), { field: 'payer_name', max: 80 });
  const payerBank = str(form.get('payer_bank'), { field: 'payer_bank', max: 80 });
  const note = str(form.get('transfer_note'), { field: 'transfer_note', max: 300 });
  const amount = int(form.get('amount') || null, { field: 'amount', min: 0, max: 1e9, nullable: true });
  const file = form.get('receipt');
  let upload = null;
  if (file && typeof file === 'object' && file.size > 0) {
    if (file.size > maxBytes) throw new HttpError(413, 'file_too_large', `Файлын хэмжээ ${maxLabel}-аас ихгүй байна.`);
    const bytes = new Uint8Array(await file.arrayBuffer());
    const kind = sniffType(bytes);
    if (!kind) throw new HttpError(415, 'invalid_file_type', 'Зөвхөн JPG, PNG, WebP эсвэл PDF файл илгээнэ үү.');
    if (d1 && kind.type === 'application/pdf') throw new HttpError(415, 'invalid_file_type', 'Баримтын зургийг (JPG, PNG, WebP) илгээнэ үү.');
    upload = { bytes, kind, sha: await sha256hex(bytes) };
  }
  if (!upload && !payer && !note) throw new HttpError(400, 'payment_details_required', 'Баримт хавсаргах эсвэл шилжүүлэгчийн нэрийг бичнэ үү.');

  let r2Key = null;
  if (upload) {
    r2Key = newReceiptKey(env, o.id, upload.kind.ext);
    await putReceipt(env, r2Key, upload.bytes, upload.kind.type, { order: String(o.id), sha256: upload.sha });
  }
  const from = o.status;
  const guard = `(SELECT status FROM orders WHERE id = ?1) IN ('pending_payment','payment_review')`;
  const stmts = [
    env.DB.prepare(`INSERT INTO payment_submissions (order_id, idempotency_key, payer_name, payer_bank, transfer_note, amount_mnt)
      SELECT ?1, ?2, ?3, ?4, ?5, ?6 WHERE ${guard}`).bind(o.id, key, payer, payerBank, note, amount),
  ];
  if (upload) stmts.push(env.DB.prepare(`INSERT INTO payment_receipts (submission_id, order_id, r2_key, content_type, size_bytes, sha256)
      SELECT id, ?1, ?2, ?3, ?4, ?5 FROM payment_submissions WHERE order_id = ?1 AND idempotency_key = ?6`).bind(o.id, r2Key, upload.kind.type, upload.bytes.length, upload.sha, key));
  if (from === 'pending_payment') stmts.push(env.DB.prepare(`INSERT INTO order_status_history (order_id, from_status, to_status, actor_type, note)
      SELECT ?1, 'pending_payment', 'payment_review', 'customer', 'Хэрэглэгч төлбөрийн мэдэгдэл илгээв' WHERE (SELECT status FROM orders WHERE id = ?1) = 'pending_payment'`).bind(o.id));
  stmts.push(env.DB.prepare(`UPDATE orders SET status = 'payment_review', payment_status = 'submitted', admin_seen_at = NULL, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
      WHERE id = ?1 AND status IN ('pending_payment','payment_review')`).bind(o.id));
  stmts.push(...queueNotification(env, 'payment.submitted', o.reference));
  try {
    const res = await env.DB.batch(stmts);
    if (!res[0].meta.changes) throw new HttpError(409, 'invalid_state', 'Захиалгын төлөв өөрчлөгдсөн байна.');
  } catch (e) {
    if (r2Key) await deleteReceiptBody(env, r2Key).catch(() => {});
    if (/UNIQUE constraint failed: payment_submissions/.test(String(e?.message))) return json({ ok: true, replayed: true, status: 'payment_review' });
    throw e;
  }
  return json({ ok: true, status: 'payment_review', status_label: STATUS_LABEL.payment_review }, 201);
}

// ---------- staff-side transitions ----------
const guardSql = `(SELECT status || ':' || stock_state FROM orders WHERE id = ?)`;

function stockStatements(env, order, items, kind, adminId, reason) {
  // kind: 'commit' (reserved→sold), 'release' (reserved→free), 'restock' (sold→back on hand)
  const expect = `${order.status}:${order.stock_state}`;
  const out = [];
  for (const it of items.filter(i => i.stock_tracked)) {
    const set = kind === 'commit' ? 'on_hand = on_hand - ?1, reserved = reserved - ?1' : kind === 'release' ? 'reserved = reserved - ?1' : 'on_hand = on_hand + ?1';
    const ch = kind === 'commit' ? [-it.quantity, -it.quantity] : kind === 'release' ? [0, -it.quantity] : [it.quantity, 0];
    out.push(env.DB.prepare(`UPDATE inventory SET ${set}, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE variant_id = ?2 AND ${guardSql.replace('?', '?3')} = ?4`)
      .bind(it.quantity, it.variant_id, order.id, expect));
    out.push(env.DB.prepare(`INSERT INTO inventory_movements (variant_id, order_id, kind, on_hand_change, reserved_change, reason, admin_id)
      SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7 WHERE ${guardSql.replace('?', '?2')} = ?8`).bind(it.variant_id, order.id, kind, ch[0], ch[1], reason, adminId, expect));
  }
  return out;
}

function historyStmt(env, order, to, actor, adminId, note) {
  return env.DB.prepare(`INSERT INTO order_status_history (order_id, from_status, to_status, actor_type, admin_id, note)
    SELECT ?1, ?2, ?3, ?4, ?5, ?6 WHERE ${guardSql.replace('?', '?1')} = ?7`).bind(order.id, order.status, to, actor, adminId, note || '', `${order.status}:${order.stock_state}`);
}

async function loadOrderItems(env, id) {
  return (await env.DB.prepare(`SELECT * FROM order_items WHERE order_id = ?`).bind(id).all()).results;
}

export async function confirmPayment(env, admin, orderId, body, ip) {
  const order = await env.DB.prepare(`SELECT * FROM orders WHERE id = ?`).bind(orderId).first();
  if (!order) throw new HttpError(404, 'not_found');
  if (order.payment_status === 'confirmed') throw new HttpError(409, 'already_paid', 'Төлбөр аль хэдийн баталгаажсан.');
  if (!['pending_payment', 'payment_review'].includes(order.status)) throw new HttpError(409, 'invalid_state', 'Энэ төлөвт төлбөр батлах боломжгүй.');
  const note = str(body.note, { field: 'note', max: 500 });
  const sid = body.submission_id == null ? null : int(body.submission_id, { field: 'submission_id', min: 1 });
  if (!sid && note.length < 5) throw new HttpError(400, 'note_required', 'Мэдэгдэлгүй төлбөрийг батлахдаа банкны хуулгаас шалгасан тайлбар бичнэ үү.');
  if (sid) {
    const s = await env.DB.prepare(`SELECT status FROM payment_submissions WHERE id = ? AND order_id = ?`).bind(sid, orderId).first();
    if (!s) throw new HttpError(404, 'submission_not_found');
    if (s.status !== 'submitted') throw new HttpError(409, 'submission_reviewed', 'Энэ мэдэгдлийг аль хэдийн шийдвэрлэсэн.');
  }
  const items = await loadOrderItems(env, orderId);
  const expect = `${order.status}:${order.stock_state}`;
  const stmts = [];
  if (sid) stmts.push(env.DB.prepare(`UPDATE payment_submissions SET status = 'confirmed', reviewed_by = ?1, reviewed_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), review_note = ?2
      WHERE id = ?3 AND status = 'submitted' AND ${guardSql.replace('?', '?4')} = ?5`).bind(admin.id, note, sid, orderId, expect));
  if (order.stock_state === 'reserved') stmts.push(...stockStatements(env, order, items, 'commit', admin.id, 'Төлбөр баталгаажсан'));
  stmts.push(historyStmt(env, order, 'paid', 'admin', admin.id, note || 'Банкны гүйлгээг гараар шалгаж баталгаажуулав'));
  stmts.push(env.DB.prepare(`UPDATE orders SET status = 'paid', payment_status = 'confirmed', paid_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'),
      stock_state = CASE stock_state WHEN 'reserved' THEN 'committed' ELSE stock_state END, reservation_expires_at = NULL, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
      WHERE id = ?1 AND status = ?2 AND stock_state = ?3`).bind(orderId, order.status, order.stock_state));
  const res = await env.DB.batch(stmts);
  if (!res[res.length - 1].meta.changes) throw new HttpError(409, 'conflict', 'Захиалга зэрэг өөрчлөгдсөн байна. Хуудсаа шинэчилнэ үү.');
  await auditStmt(env, { adminId: admin.id, action: 'payment.confirm', entityType: 'order', entityId: order.reference, details: { submission: sid, total: order.total_mnt }, ip }).run();
  return { ok: true };
}

export async function rejectPayment(env, admin, orderId, body, ip) {
  const order = await env.DB.prepare(`SELECT * FROM orders WHERE id = ?`).bind(orderId).first();
  if (!order) throw new HttpError(404, 'not_found');
  if (order.status !== 'payment_review') throw new HttpError(409, 'invalid_state', 'Шалгаж буй төлбөр алга.');
  const sid = int(body.submission_id, { field: 'submission_id', min: 1, required: true });
  const note = str(body.note, { field: 'note', required: true, min: 3, max: 500 });
  const s = await env.DB.prepare(`SELECT status FROM payment_submissions WHERE id = ? AND order_id = ?`).bind(sid, orderId).first();
  if (!s || s.status !== 'submitted') throw new HttpError(409, 'submission_reviewed');
  const open = await env.DB.prepare(`SELECT COUNT(*) AS n FROM payment_submissions WHERE order_id = ? AND status = 'submitted' AND id != ?`).bind(orderId, sid).first();
  const settings = await getSettings(env, ['ordering']);
  const expect = `${order.status}:${order.stock_state}`;
  const stmts = [
    env.DB.prepare(`UPDATE payment_submissions SET status = 'rejected', reviewed_by = ?1, reviewed_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), review_note = ?2
      WHERE id = ?3 AND status = 'submitted' AND ${guardSql.replace('?', '?4')} = ?5`).bind(admin.id, note, sid, orderId, expect),
  ];
  if (!open.n) {
    // Back to awaiting payment, with a fresh reservation window so the customer can transfer again.
    stmts.push(historyStmt(env, order, 'pending_payment', 'admin', admin.id, 'Төлбөр баталгаажаагүй: ' + note));
    stmts.push(env.DB.prepare(`UPDATE orders SET status = 'pending_payment', payment_status = 'rejected', reservation_expires_at = ?1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
      WHERE id = ?2 AND status = ?3 AND stock_state = ?4`).bind(addHours(Number(settings.ordering.reservation_hours) || 24), orderId, order.status, order.stock_state));
  }
  const res = await env.DB.batch(stmts);
  if (!res[0].meta.changes) throw new HttpError(409, 'conflict');
  await auditStmt(env, { adminId: admin.id, action: 'payment.reject', entityType: 'order', entityId: order.reference, details: { submission: sid, note }, ip }).run();
  return { ok: true };
}

export async function advanceStatus(env, admin, orderId, body, ip) {
  const order = await env.DB.prepare(`SELECT * FROM orders WHERE id = ?`).bind(orderId).first();
  if (!order) throw new HttpError(404, 'not_found');
  const to = str(body.to, { field: 'to', required: true, max: 30 });
  if (!(NEXT_STATUS[order.status] || []).includes(to))
    throw new HttpError(409, 'invalid_transition', `"${STATUS_LABEL[order.status]}" төлөвөөс "${STATUS_LABEL[to] || to}" руу шилжих боломжгүй.`);
  const note = str(body.note, { field: 'note', max: 500 });
  const res = await env.DB.batch([
    historyStmt(env, order, to, 'admin', admin.id, note),
    env.DB.prepare(`UPDATE orders SET status = ?1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?2 AND status = ?3 AND stock_state = ?4`)
      .bind(to, orderId, order.status, order.stock_state),
  ]);
  if (!res[1].meta.changes) throw new HttpError(409, 'conflict');
  await auditStmt(env, { adminId: admin.id, action: 'order.status', entityType: 'order', entityId: order.reference, details: { from: order.status, to }, ip }).run();
  return { ok: true };
}

export async function cancelOrder(env, actor, orderId, body, ip) {
  const order = await env.DB.prepare(`SELECT * FROM orders WHERE id = ?`).bind(orderId).first();
  if (!order) throw new HttpError(404, 'not_found');
  if (order.status === 'cancelled' || order.status === 'completed') throw new HttpError(409, 'invalid_state', 'Энэ захиалгыг цуцлах боломжгүй.');
  const paid = !UNPAID.includes(order.status);
  const system = actor === 'system';
  if (paid && !system && actor.role !== 'owner') throw new HttpError(403, 'forbidden', 'Төлбөр баталгаажсан захиалгыг зөвхөн эзэн цуцална.');
  const reason = system ? 'Төлбөр хүлээх хугацаа дууссан' : str(body.reason, { field: 'reason', required: true, min: 3, max: 300 });
  const restock = paid && bool(body.restock);
  const items = await loadOrderItems(env, orderId);
  const adminId = system ? null : actor.id;
  const stmts = [];
  if (order.stock_state === 'reserved') stmts.push(...stockStatements(env, order, items, 'release', adminId, 'Захиалга цуцлагдсан: нөөц чөлөөлөв'));
  if (order.stock_state === 'committed' && restock) stmts.push(...stockStatements(env, order, items, 'restock', adminId, 'Цуцалсан захиалгын барааг агуулахад буцаав'));
  stmts.push(historyStmt(env, order, 'cancelled', system ? 'system' : 'admin', adminId, reason));
  const newStock = order.stock_state === 'reserved' ? 'released' : order.stock_state === 'committed' && restock ? 'restocked' : order.stock_state;
  stmts.push(env.DB.prepare(`UPDATE orders SET status = 'cancelled', stock_state = ?1, cancelled_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), cancel_reason = ?2,
      reservation_expires_at = NULL, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?3 AND status = ?4 AND stock_state = ?5`)
    .bind(newStock, reason, orderId, order.status, order.stock_state));
  const res = await env.DB.batch(stmts);
  if (!res[res.length - 1].meta.changes) throw new HttpError(409, 'conflict');
  if (!system) await auditStmt(env, { adminId, action: 'order.cancel', entityType: 'order', entityId: order.reference, details: { from: order.status, reason, restock }, ip }).run();
  return { ok: true };
}

// Cancels unpaid orders whose reservation window passed (customer never submitted a payment).
// Orders in payment review are never expired automatically.
export async function expireReservations(env, limit = 50) {
  const { results } = await env.DB.prepare(`SELECT id FROM orders WHERE status = 'pending_payment' AND reservation_expires_at IS NOT NULL AND reservation_expires_at < ? ORDER BY reservation_expires_at LIMIT ?`)
    .bind(nowIso(), limit).all();
  let n = 0;
  for (const r of results) { try { await cancelOrder(env, 'system', r.id, {}, null); n++; } catch { /* concurrent change; next run */ } }
  return n;
}
