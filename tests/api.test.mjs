// BSS Stage F · automated API tests against a real local Worker (wrangler dev, local D1 + R2 simulators).
// Each run uses a fresh throw-away database in .wrangler/test-state; nothing touches staging or production.
//   npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { rmSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

const PORT = 8799, BASE = `http://127.0.0.1:${PORT}`;
const STATE = '.wrangler/test-state';
const SETUP_TOKEN = randomBytes(30).toString('base64url');
const OWNER = { username: 'owner', password: 'Gold-Vault-' + randomBytes(6).toString('hex') };
const STAFF = { username: 'sales1', password: 'Blue-Desk-' + randomBytes(6).toString('hex') };
let proc, devVarsBackup = null;
const wrangler = './node_modules/.bin/wrangler';
const rid = () => randomBytes(18).toString('base64url');
let ipSeq = 1;
const freshIp = () => `10.0.${(ipSeq >> 8) & 255}.${ipSeq++ & 255}`;

before(async () => {
  rmSync(STATE, { recursive: true, force: true });
  if (existsSync('.dev.vars')) devVarsBackup = readFileSync('.dev.vars', 'utf8');
  writeFileSync('.dev.vars', `TOKEN_SECRET=${randomBytes(48).toString('base64url')}\nSETUP_TOKEN=${SETUP_TOKEN}\n`);
  // No `wrangler d1 migrations apply` here on purpose: the Worker must set up an empty database by itself (phone-only owners).
  proc = spawn(wrangler, ['dev', '--local', '--port', String(PORT), '--ip', '127.0.0.1', '--persist-to', STATE, '--var', 'ORDER_RATE_PER_HOUR:500'], { stdio: 'ignore' });
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(BASE + '/api/health')).ok) return; } catch { /* starting */ }
    await new Promise(r => setTimeout(r, 500));
  }
  throw new Error('worker did not start');
});
after(() => {
  proc?.kill();
  if (devVarsBackup !== null) writeFileSync('.dev.vars', devVarsBackup);
});

// ---- tiny client ----
class Admin {
  constructor() { this.cookie = ''; this.csrf = ''; this.ip = freshIp(); }
  async req(method, path, body, extra = {}) {
    const headers = { 'CF-Connecting-IP': this.ip, ...(extra.headers || {}) };
    if (this.cookie) headers.Cookie = this.cookie;
    if (this.csrf && method !== 'GET' && !extra.noCsrf) headers['X-CSRF-Token'] = this.csrf;
    let payload = body;
    if (body && !(body instanceof FormData)) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
    const r = await fetch(BASE + path, { method, headers, body: payload, redirect: 'manual' });
    const sc = r.headers.get('set-cookie'); if (sc) this.cookie = sc.split(';')[0];
    const ct = r.headers.get('content-type') || '';
    const data = ct.includes('json') ? await r.json() : await r.arrayBuffer();
    return { status: r.status, data, headers: r.headers };
  }
  async login(u) {
    const r = await this.req('POST', '/api/admin/login', u);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    this.csrf = r.data.csrf; return r;
  }
}
async function api(method, path, body, headers = {}) {
  const h = { 'CF-Connecting-IP': headers.ip || '10.9.9.9', ...headers };
  delete h.ip;
  let payload = body;
  if (body && !(body instanceof FormData)) { h['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const r = await fetch(BASE + path, { method, headers: h, body: payload });
  const ct = r.headers.get('content-type') || '';
  return { status: r.status, data: ct.includes('json') ? await r.json() : await r.text(), headers: r.headers };
}
const customer = (o = {}) => ({ name: 'Туршилт Хэрэглэгч', phone: '99112233', city: 'Улаанбаатар', district: 'Сүхбаатар', khoroo: '1-р хороо', address: 'Туршилтын байр 1, тоот 2', ...o });
async function placeOrder(items, opts = {}) {
  const q = await api('POST', '/api/quote', { items, delivery: opts.delivery || { method: 'delivery', zone_id: zoneId } });
  const total = opts.expected_total ?? q.data.total_mnt;
  return api('POST', '/api/orders', { items, delivery: opts.delivery || { method: 'delivery', zone_id: zoneId }, customer: customer(opts.customer), privacy_accepted: true, expected_total: total },
    { 'Idempotency-Key': opts.key || rid(), ip: opts.ip || freshIp() });
}
const png = () => new Uint8Array([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 0x1F, 0x15, 0xC4, 0x89]);

const owner = new Admin();
let zoneId, variants = {}, staffAdmin;
const GOLD = 'ON-GSW-DRC-2270', TECH = 'MT-WHEY-TCS-2400', CREA = 'ON-CREA-UNF-300';

test('public catalog lists the 13 products at the price-list prices; ordering closed until the owner opens it', async () => {
  const r = await api('GET', '/api/catalog');
  assert.equal(r.status, 200);
  assert.equal(r.data.products.length, 13);
  const prices = Object.fromEntries(r.data.products.flatMap(p => p.variants.map(v => [v.sku, v.price_mnt])));
  assert.equal(prices[GOLD], 699000); assert.equal(prices[TECH], 199000); assert.equal(prices[CREA], 119000);
  assert.equal(prices['BELT-NGU-M'], 89000); assert.equal(prices['BELT-NPNG-L'], 89000);
  assert.ok(!('ON-GSW-EMC-2560' in prices), 'archived 2.56 кг variant hidden');
  const inStock = new Set([TECH, CREA, 'BELT-NGU-M', 'BELT-NPNG-L']);
  for (const p of r.data.products) for (const v of p.variants) {
    assert.equal(v.purchasable, v.sku.startsWith('BELT-'), v.sku + ': only the belts have a stock count in the migrations');
    assert.equal(v.availability_label, inStock.has(v.sku) ? 'Бэлэн байгаа' : 'Дууссан', v.sku);
  }
  assert.equal(r.data.settings.ordering.open, false);
  const text = JSON.stringify(r.data);
  for (const bad of ['Open Food Facts', 'bank_name', 'account_number']) assert.ok(!text.includes(bad), 'catalog leaks ' + bad);
});

test('ordering is closed while the store is not configured', async () => {
  const r = await api('POST', '/api/orders', { items: [{ sku: GOLD, qty: 1 }], delivery: { method: 'delivery' }, customer: customer(), privacy_accepted: true, expected_total: 699000 },
    { 'Idempotency-Key': rid() });
  assert.equal(r.status, 403);
  assert.equal(r.data.error, 'ordering_closed');
});

test('admin APIs refuse anonymous requests', async () => {
  for (const [m, p] of [['GET', '/api/admin/summary'], ['GET', '/api/admin/orders'], ['GET', '/api/admin/orders.csv'], ['GET', '/api/admin/receipts/1'], ['PUT', '/api/admin/settings/bank'], ['POST', '/api/admin/ordering']]) {
    const r = await api(m, p, m === 'GET' ? undefined : {});
    assert.equal(r.status, 401, `${m} ${p}`);
  }
});

test('owner setup needs the one-time setup token and works only once', async () => {
  let r = await api('GET', '/api/admin/setup');
  assert.equal(r.data.owner_exists, false); assert.equal(r.data.setup_token_configured, true);
  r = await api('POST', '/api/admin/setup', { setup_token: 'wrong-token-wrong-token-wrong-token', ...OWNER, display_name: 'Эзэн' });
  assert.equal(r.status, 403);
  r = await api('POST', '/api/admin/setup', { setup_token: SETUP_TOKEN, username: 'owner', password: 'short', display_name: 'Эзэн' });
  assert.equal(r.status, 400, 'weak password rejected');
  r = await api('POST', '/api/admin/setup', { setup_token: SETUP_TOKEN, ...OWNER, display_name: 'Эзэн' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  r = await api('POST', '/api/admin/setup', { setup_token: SETUP_TOKEN, username: 'owner2', password: OWNER.password + 'x', display_name: 'X' });
  assert.equal(r.status, 410, 'second owner via setup refused');
});

test('login: wrong password is generic, cookie is HttpOnly + SameSite=Strict, CSRF enforced', async () => {
  const bad = await new Admin().req('POST', '/api/admin/login', { username: 'owner', password: 'nope-nope-nope' });
  assert.equal(bad.status, 401);
  const unknown = await new Admin().req('POST', '/api/admin/login', { username: 'ghost', password: 'nope-nope-nope' });
  assert.equal(unknown.status, 401);
  assert.equal(unknown.data.error, bad.data.error);
  const r = await owner.login(OWNER);
  const sc = r.headers.get('set-cookie');
  assert.match(sc, /HttpOnly/i); assert.match(sc, /SameSite=Strict/i);
  const noCsrf = await owner.req('POST', '/api/admin/orders/1/notes', { body: 'x' }, { noCsrf: true });
  assert.equal(noCsrf.status, 403); assert.equal(noCsrf.data.error, 'csrf');
  const badOrigin = await owner.req('POST', '/api/admin/delivery-zones', { name: 'x', fee_mnt: 1, active: true }, { headers: { Origin: 'https://evil.example' } });
  assert.equal(badOrigin.status, 403);
});

test('brute force: account locks after repeated failures', async () => {
  // separate account so the main owner is not locked
  const r = await owner.req('POST', '/api/admin/staff', { username: 'locktest', display_name: 'Lock', password: 'Lock-test-pass-123', role: 'sales', owner_password: OWNER.password });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const a = new Admin();
  for (let i = 0; i < 5; i++) await a.req('POST', '/api/admin/login', { username: 'locktest', password: 'wrong-password-' + i });
  const good = await a.req('POST', '/api/admin/login', { username: 'locktest', password: 'Lock-test-pass-123' });
  assert.equal(good.status, 429, 'locked even with the right password');
});

test('owner configures the store; checklist blocks activation until everything is set', async () => {
  let r = await owner.req('POST', '/api/admin/ordering', { live: true, password: OWNER.password, confirm: 'ИДЭВХЖҮҮЛЭХ' });
  assert.equal(r.status, 409); assert.equal(r.data.error, 'checklist_incomplete');

  r = await owner.req('PUT', '/api/admin/settings/bank', { bank_name: 'Туршилтын банк (staging)', account_holder: 'BSS staging', account_number: '000 111 222', instructions: 'Гүйлгээний утгад захиалгын дугаараа бичнэ үү.', password: 'wrong' });
  assert.equal(r.status, 403, 'bank change needs password');
  r = await owner.req('PUT', '/api/admin/settings/bank', { bank_name: 'Туршилтын банк (staging)', account_holder: 'BSS staging', account_number: '000 111 222', instructions: 'Гүйлгээний утгад захиалгын дугаараа бичнэ үү.', password: OWNER.password });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  r = await owner.req('POST', '/api/admin/delivery-zones', { name: 'Улаанбаатар (staging)', fee_mnt: 5000, eta_text: '1-2 хоног', active: true });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  r = await owner.req('PUT', '/api/admin/settings/policies', { privacy: 'Staging privacy text, long enough for the checklist rule.', returns: 'Staging returns text, long enough for the checklist rule.', delivery: 'Staging delivery text.' });
  assert.equal(r.status, 200);
  r = await owner.req('PUT', '/api/admin/settings/contact', { phone: '89998781', instagram: 'best_sellingstore_', confirmed: true });
  assert.equal(r.status, 200);
  r = await owner.req('PUT', '/api/admin/settings/ordering', { reservation_hours: 24, reservation_confirmed: true, max_qty_per_item: 10, receipt_max_mb: 1, receipt_retention_days: 0 });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  r = await owner.req('GET', '/api/admin/products');
  for (const p of r.data.products) for (const v of p.variants) variants[v.sku] = { id: v.id, product: p.id };
  for (const [sku, qty] of [[GOLD, 1], [TECH, 10], [CREA, 3]]) {
    const s = await owner.req('POST', `/api/admin/inventory/${variants[sku].id}`, { op: 'set', qty, reason: 'Staging count' });
    assert.equal(s.status, 200, JSON.stringify(s.data));
    const pr = await owner.req('PATCH', `/api/admin/products/${variants[sku].product}`, { variants: [{ id: variants[sku].id, spec_status: 'owner_confirmed' }] });
    assert.equal(pr.status, 200, JSON.stringify(pr.data));
  }
  r = await owner.req('POST', '/api/admin/ordering', { live: true, password: OWNER.password, confirm: 'wrong' });
  assert.equal(r.status, 400);
  r = await owner.req('POST', '/api/admin/ordering', { live: true, password: OWNER.password, confirm: 'ИДЭВХЖҮҮЛЭХ' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const cat = await api('GET', '/api/catalog');
  assert.equal(cat.data.settings.ordering.open, true);
  zoneId = cat.data.settings.zones[0].id;
});

test('two customers racing for the last unit: exactly one wins, stock never goes negative', async () => {
  const [a, b] = await Promise.all([placeOrder([{ sku: GOLD, qty: 1 }]), placeOrder([{ sku: GOLD, qty: 1 }])]);
  const codes = [a.status, b.status].sort();
  assert.deepEqual(codes, [201, 409], JSON.stringify([a.data, b.data]));
  const inv = (await owner.req('GET', '/api/admin/summary')).data.inventory.find(i => i.sku === GOLD);
  assert.equal(inv.on_hand, 1); assert.equal(inv.reserved, 1); assert.equal(inv.available, 0);
  const cat = await api('GET', '/api/catalog');
  const v = cat.data.products.flatMap(p => p.variants).find(v => v.sku === GOLD);
  assert.equal(v.purchasable, false); assert.equal(v.availability_label, 'Дууссан');
});

test('manipulated totals, unknown SKUs, invalid quantities and missing privacy consent are rejected', async () => {
  let r = await placeOrder([{ sku: TECH, qty: 1 }], { expected_total: 1000 });
  assert.equal(r.status, 409); assert.equal(r.data.error, 'price_changed'); assert.equal(r.data.quote.total_mnt, 204000);
  r = await api('POST', '/api/orders', { items: [{ sku: TECH, qty: 1, price_mnt: 1 }], delivery: { method: 'delivery', zone_id: zoneId }, customer: customer(), privacy_accepted: true, expected_total: 204000 },
    { 'Idempotency-Key': rid(), ip: freshIp() });
  assert.equal(r.status, 201, 'client price field ignored; server price used');
  assert.equal(r.data.total_mnt, 204000);
  for (const items of [[{ sku: TECH, qty: 0 }], [{ sku: TECH, qty: -2 }], [{ sku: TECH, qty: 1.5 }], [{ sku: TECH, qty: 11 }], [{ sku: 'FAKE', qty: 1 }], []]) {
    const x = await placeOrder(items, { expected_total: 1 });
    assert.ok([400, 409].includes(x.status), JSON.stringify(items) + ' -> ' + x.status);
  }
  r = await placeOrder([{ sku: TECH, qty: 10 }], { expected_total: 10 * 199000 + 5000 });
  assert.equal(r.status, 409, 'more than available');
  r = await api('POST', '/api/orders', { items: [{ sku: CREA, qty: 1 }], delivery: { method: 'delivery', zone_id: zoneId }, customer: customer(), privacy_accepted: false, expected_total: 124000 },
    { 'Idempotency-Key': rid(), ip: freshIp() });
  assert.equal(r.status, 400); assert.equal(r.data.error, 'privacy_required');
  r = await placeOrder([{ sku: CREA, qty: 1 }], { customer: { phone: '12345' } });
  assert.equal(r.status, 400);
  r = await placeOrder([{ sku: CREA, qty: 1 }], { delivery: { method: 'pickup' } });
  assert.equal(r.status, 409, 'pickup disabled until owner enables it');
});

test('repeated clicks / retries with the same Idempotency-Key create one order', async () => {
  const key = rid(), ip = freshIp();
  const results = await Promise.all([1, 2, 3].map(() => placeOrder([{ sku: CREA, qty: 1 }], { key, ip })));
  const refs = new Set(results.filter(r => r.status < 300).map(r => r.data.reference));
  assert.equal(refs.size, 1, JSON.stringify(results.map(r => [r.status, r.data])));
  const other = await placeOrder([{ sku: CREA, qty: 2 }], { key, ip });
  assert.equal(other.status, 422, 'same key with different content refused');
  const inv = (await owner.req('GET', '/api/admin/summary')).data.inventory.find(i => i.sku === CREA);
  assert.equal(inv.reserved, 1);
});

let order; // full customer-to-delivery flow
test('customer tracking needs the private token; reference alone reveals nothing', async () => {
  const r = await placeOrder([{ sku: CREA, qty: 1 }], { customer: { email: 'test@example.com' } });
  assert.equal(r.status, 201);
  order = r.data;
  assert.match(order.reference, /^BSS-[0-9A-Z]{4}-[0-9A-Z]{4}$/);
  assert.ok(order.token.length >= 40);
  let t = await api('GET', `/api/orders/${order.reference}`);
  assert.equal(t.status, 404);
  t = await api('GET', `/api/orders/${order.reference}`, undefined, { 'X-Order-Token': order.token.slice(0, -2) + 'xx' });
  assert.equal(t.status, 404);
  t = await api('GET', `/api/orders/BSS-0000-0000`, undefined, { 'X-Order-Token': order.token });
  assert.equal(t.status, 404);
  t = await api('GET', `/api/orders/${order.reference}`, undefined, { 'X-Order-Token': order.token });
  assert.equal(t.status, 200);
  assert.equal(t.data.status, 'pending_payment'); assert.equal(t.data.status_label, 'Төлбөр хүлээгдэж буй');
  assert.equal(t.data.payment.amount_mnt, 124000);
  assert.equal(t.data.payment.payment_reference, order.reference);
  assert.match(t.data.customer.phone, /\*/, 'phone masked');
  assert.equal(t.headers.get('cache-control'), 'no-store');
});

test('receipt upload: bad types rejected, oversize rejected, good PNG accepted, never auto-paid', async () => {
  const h = { 'X-Order-Token': order.token, ip: freshIp() };
  const send = (blob, name) => { const f = new FormData(); f.set('idempotency_key', rid()); f.set('payer_name', 'Туршилт'); f.set('receipt', blob, name); return api('POST', `/api/orders/${order.reference}/payments`, f, h); };
  let r = await send(new Blob(['<script>alert(1)</script>'], { type: 'image/png' }), 'x.png');
  assert.equal(r.status, 415, 'html disguised as png');
  r = await send(new Blob([new Uint8Array([0x4D, 0x5A, 0x90, 0])], { type: 'application/pdf' }), 'a.pdf');
  assert.equal(r.status, 415, 'exe disguised as pdf');
  r = await send(new Blob([new TextEncoder().encode('%PDF-1.4 real pdf header')], { type: 'application/pdf' }), 'b.pdf');
  assert.equal(r.status, 415, 'without R2, receipts are images only (kept in D1)');
  const big = new Uint8Array(1024 * 1024 + 10); big.set(png());
  r = await send(new Blob([big], { type: 'image/png' }), 'big.png');
  assert.equal(r.status, 413);
  const f = new FormData(); f.set('idempotency_key', 'same-key-1234567890'); f.set('payer_name', 'Туршилт'); f.set('receipt', new Blob([png()], { type: 'image/png' }), '../../evil name.png');
  r = await api('POST', `/api/orders/${order.reference}/payments`, f, h);
  assert.equal(r.status, 201, JSON.stringify(r.data));
  r = await api('POST', `/api/orders/${order.reference}/payments`, f, h);
  assert.equal(r.status, 200); assert.equal(r.data.replayed, true);
  const t = await api('GET', `/api/orders/${order.reference}`, undefined, { 'X-Order-Token': order.token });
  assert.equal(t.data.status, 'payment_review'); assert.notEqual(t.data.payment_status, 'confirmed');
  const noTok = new FormData(); noTok.set('idempotency_key', rid()); noTok.set('payer_name', 'x');
  r = await api('POST', `/api/orders/${order.reference}/payments`, noTok);
  assert.equal(r.status, 404, 'cannot submit for an order without its token');
});

test('receipts are private: no public URL, staff without permission cannot read them', async () => {
  for (const p of ['/receipts/', '/media/receipts/1', `/media/../receipts/1`]) {
    const r = await api('GET', p);
    assert.notEqual(r.status, 200, p);
  }
  let r = await owner.req('POST', '/api/admin/staff', { username: STAFF.username, display_name: 'Борлуулагч', password: STAFF.password, role: 'sales', can_verify_payments: false, owner_password: OWNER.password });
  assert.equal(r.status, 201);
  staffAdmin = new Admin(); await staffAdmin.login(STAFF);
  const list = await owner.req('GET', '/api/admin/orders?q=' + order.reference);
  order.id = list.data.orders[0].id;
  const detail = await owner.req('GET', `/api/admin/orders/${order.id}`);
  const receiptId = detail.data.submissions[0].receipts[0].id;
  order.submission = detail.data.submissions[0].id;
  const own = await owner.req('GET', `/api/admin/receipts/${receiptId}`);
  assert.equal(own.status, 200);
  assert.equal(own.headers.get('content-type'), 'image/png');
  assert.match(own.headers.get('cache-control'), /no-store/);
  const st = await staffAdmin.req('GET', `/api/admin/receipts/${receiptId}`);
  assert.equal(st.status, 403);
  const sd = await staffAdmin.req('GET', `/api/admin/orders/${order.id}`);
  assert.equal(sd.data.submissions[0].receipts.length, 0, 'receipt metadata hidden from staff without permission');
  assert.equal(sd.data.order.token_nonce, undefined);
});

test('role restrictions: sales staff cannot touch bank, staff, settings, export or confirm payments', async () => {
  const checks = [
    ['PUT', '/api/admin/settings/bank', { bank_name: 'x', account_holder: 'x', account_number: '1', password: STAFF.password }],
    ['PUT', '/api/admin/settings/contact', { phone: '99999999' }],
    ['GET', '/api/admin/staff'], ['POST', '/api/admin/staff', {}], ['GET', '/api/admin/orders.csv'], ['GET', '/api/admin/audit'],
    ['POST', '/api/admin/ordering', { live: false }], [ 'POST', `/api/admin/inventory/${variants[TECH].id}`, { op: 'increase', qty: 100, reason: 'hack' }],
    ['PATCH', `/api/admin/products/${variants[TECH].product}`, { variants: [{ id: variants[TECH].id, price_mnt: 1 }] }],
    ['POST', `/api/admin/orders/${order.id}/confirm-payment`, { submission_id: order.submission }],
  ];
  for (const [m, p, b] of checks) {
    const r = await staffAdmin.req(m, p, b);
    assert.equal(r.status, 403, `${m} ${p} -> ${r.status}`);
  }
  const ok = await staffAdmin.req('GET', '/api/admin/summary');
  assert.equal(ok.status, 200);
});

test('payment confirmation commits stock exactly once; repeat confirm is refused', async () => {
  const before = (await owner.req('GET', '/api/admin/summary')).data.inventory.find(i => i.sku === CREA);
  const [a, b] = await Promise.all([
    owner.req('POST', `/api/admin/orders/${order.id}/confirm-payment`, { submission_id: order.submission, note: 'Банкны хуулгаас шалгав' }),
    owner.req('POST', `/api/admin/orders/${order.id}/confirm-payment`, { submission_id: order.submission, note: 'Банкны хуулгаас шалгав' }),
  ]);
  assert.deepEqual([a.status, b.status].sort(), [200, 409], JSON.stringify([a.data, b.data]));
  const again = await owner.req('POST', `/api/admin/orders/${order.id}/confirm-payment`, { note: 'again again' });
  assert.equal(again.status, 409);
  const after = (await owner.req('GET', '/api/admin/summary')).data.inventory.find(i => i.sku === CREA);
  assert.equal(after.on_hand, before.on_hand - 1);
  assert.equal(after.reserved, before.reserved - 1);
  const t = await api('GET', `/api/orders/${order.reference}`, undefined, { 'X-Order-Token': order.token });
  assert.equal(t.data.status_label, 'Төлбөр баталгаажсан');
  assert.equal(t.data.payment, null, 'bank details no longer shown after payment');
});

test('status transitions follow the allowed path only', async () => {
  let r = await staffAdmin.req('POST', `/api/admin/orders/${order.id}/status`, { to: 'completed' });
  assert.equal(r.status, 409, 'cannot skip to completed');
  for (const to of ['preparing', 'shipped', 'completed']) {
    r = await staffAdmin.req('POST', `/api/admin/orders/${order.id}/status`, { to });
    assert.equal(r.status, 200, to + ' ' + JSON.stringify(r.data));
  }
  r = await owner.req('POST', `/api/admin/orders/${order.id}/cancel`, { reason: 'too late' });
  assert.equal(r.status, 409);
  const t = await api('GET', `/api/orders/${order.reference}`, undefined, { 'X-Order-Token': order.token });
  assert.deepEqual(t.data.timeline.map(x => x.status), ['new', 'pending_payment', 'payment_review', 'paid', 'preparing', 'shipped', 'completed']);
});

test('an unpaid order cannot be shipped; cancelling releases its reservation', async () => {
  const r = await placeOrder([{ sku: TECH, qty: 2 }]);
  assert.equal(r.status, 201);
  const id = (await owner.req('GET', '/api/admin/orders?q=' + r.data.reference)).data.orders[0].id;
  let x = await owner.req('POST', `/api/admin/orders/${id}/status`, { to: 'shipped' });
  assert.equal(x.status, 409);
  const before = (await owner.req('GET', '/api/admin/summary')).data.inventory.find(i => i.sku === TECH);
  x = await staffAdmin.req('POST', `/api/admin/orders/${id}/cancel`, { reason: 'Хэрэглэгч цуцлав' });
  assert.equal(x.status, 200, JSON.stringify(x.data));
  const after = (await owner.req('GET', '/api/admin/summary')).data.inventory.find(i => i.sku === TECH);
  assert.equal(after.reserved, before.reserved - 2); assert.equal(after.on_hand, before.on_hand);
  x = await owner.req('POST', `/api/admin/orders/${id}/cancel`, { reason: 'twice' });
  assert.equal(x.status, 409, 'cannot release twice');
});

test('rejecting a payment returns the order to awaiting payment', async () => {
  const r = await placeOrder([{ sku: TECH, qty: 1 }]);
  const f = new FormData(); f.set('idempotency_key', rid()); f.set('payer_name', 'Хэн нэгэн'); f.set('transfer_note', r.data.reference);
  const s = await api('POST', `/api/orders/${r.data.reference}/payments`, f, { 'X-Order-Token': r.data.token });
  assert.equal(s.status, 201);
  const id = (await owner.req('GET', '/api/admin/orders?q=' + r.data.reference)).data.orders[0].id;
  const d = await owner.req('GET', `/api/admin/orders/${id}`);
  const x = await owner.req('POST', `/api/admin/orders/${id}/reject-payment`, { submission_id: d.data.submissions[0].id, note: 'Гүйлгээ олдсонгүй' });
  assert.equal(x.status, 200, JSON.stringify(x.data));
  const t = await api('GET', `/api/orders/${r.data.reference}`, undefined, { 'X-Order-Token': r.data.token });
  assert.equal(t.data.status, 'pending_payment'); assert.equal(t.data.payment_status, 'rejected');
});

test('inventory cannot be set below reserved stock or go negative', async () => {
  const inv = (await owner.req('GET', '/api/admin/summary')).data.inventory.find(i => i.sku === TECH);
  let r = await owner.req('POST', `/api/admin/inventory/${variants[TECH].id}`, { op: 'set', qty: inv.reserved - 1 < 0 ? 0 : inv.reserved - 1, reason: 'test' });
  if (inv.reserved > 0) assert.equal(r.status, 409, JSON.stringify(r.data));
  r = await owner.req('POST', `/api/admin/inventory/${variants[TECH].id}`, { op: 'decrease', qty: 100000, reason: 'test' });
  assert.equal(r.status, 409);
  r = await owner.req('POST', `/api/admin/inventory/${variants[TECH].id}`, { op: 'increase', qty: 2, reason: 'Шинэ ачаа' });
  assert.equal(r.status, 200);
  const mv = await owner.req('GET', `/api/admin/inventory/movements?variant=${variants[TECH].id}`);
  assert.ok(mv.data.movements.some(m => m.kind === 'increase' && m.on_hand_change === 2));
});

test('price change: historical orders keep their price; customer is told before ordering', async () => {
  const pid = variants[CREA].product;
  let r = await owner.req('PATCH', `/api/admin/products/${pid}`, { variants: [{ id: variants[CREA].id, price_mnt: 129000 }] });
  assert.equal(r.status, 200);
  const stale = await api('POST', '/api/orders', { items: [{ sku: CREA, qty: 1 }], delivery: { method: 'delivery', zone_id: zoneId }, customer: customer(), privacy_accepted: true, expected_total: 124000 },
    { 'Idempotency-Key': rid(), ip: freshIp() });
  assert.equal(stale.status, 409); assert.equal(stale.data.error, 'price_changed'); assert.equal(stale.data.quote.total_mnt, 134000);
  const d = await owner.req('GET', `/api/admin/orders/${order.id}`);
  assert.equal(d.data.items[0].unit_price_mnt, 119000);
  assert.equal(d.data.order.total_mnt, 124000);
  await owner.req('PATCH', `/api/admin/products/${pid}`, { variants: [{ id: variants[CREA].id, price_mnt: 119000 }] });
});

test('expired reservations are released automatically', async () => {
  await owner.req('PUT', '/api/admin/settings/ordering', { reservation_hours: 1, reservation_confirmed: true, max_qty_per_item: 10, receipt_max_mb: 1 });
  const r = await placeOrder([{ sku: TECH, qty: 1 }]);
  assert.equal(r.status, 201);
  const reservedBefore = (await owner.req('GET', '/api/admin/summary')).data.inventory.find(i => i.sku === TECH).reserved;
  // Move the expiry into the past directly in the local test database, then let the server's own cleanup run.
  execFileSync(wrangler, ['d1', 'execute', 'DB', '--local', '--persist-to', STATE, '--command', `UPDATE orders SET reservation_expires_at = '2000-01-01T00:00:00.000Z' WHERE reference = '${r.data.reference}'`], { stdio: 'ignore' });
  const s = await owner.req('GET', '/api/admin/summary');
  assert.equal(s.data.inventory.find(i => i.sku === TECH).reserved, reservedBefore - 1);
  const t = await api('GET', `/api/orders/${r.data.reference}`, undefined, { 'X-Order-Token': r.data.token });
  assert.equal(t.data.status, 'cancelled');
});

test('dashboard metrics come from real records; CSV export escapes formulas', async () => {
  await placeOrder([{ sku: TECH, qty: 1 }], { customer: { name: '=HYPERLINK("http://evil")', address: '+cmd|calc!A1 тоот 5' } });
  const s = await owner.req('GET', '/api/admin/summary');
  const m = s.data.metrics;
  const list = await owner.req('GET', '/api/admin/orders');
  assert.equal(m.total_orders, list.data.total);
  assert.equal(m.verified_revenue_mnt, 124000, 'only the confirmed order counts');
  assert.equal(m.completed, 1);
  const csv = await owner.req('GET', '/api/admin/orders.csv');
  assert.equal(csv.status, 200);
  const text = new TextDecoder().decode(csv.data);
  assert.ok(text.includes(`"'=HYPERLINK`), 'formula neutralised');
  assert.ok(text.includes(`"'+cmd`), 'formula neutralised');
  assert.ok(!/(^|,)"?=HYPERLINK/m.test(text));
});

test('changing bank details pauses live ordering; logout and revoked sessions lose access', async () => {
  let r = await owner.req('PUT', '/api/admin/settings/bank', { bank_name: 'Туршилтын банк 2', account_holder: 'BSS staging', account_number: '000 111 333', password: OWNER.password });
  assert.equal(r.status, 200); assert.equal(r.data.ordering_paused, true);
  const cat = await api('GET', '/api/catalog');
  assert.equal(cat.data.settings.ordering.open, false);
  const audit = await owner.req('GET', '/api/admin/audit');
  const bankEntry = audit.data.entries.find(e => e.action === 'settings.bank');
  assert.ok(bankEntry); assert.ok(!bankEntry.details.includes('000 111 333'), 'full account number not in audit log');
  const staffCookie = staffAdmin.cookie;
  r = await owner.req('GET', '/api/admin/staff');
  const sid = r.data.staff.find(s => s.username === STAFF.username).id;
  r = await owner.req('PATCH', `/api/admin/staff/${sid}`, { active: false, owner_password: OWNER.password });
  assert.equal(r.status, 200);
  r = await staffAdmin.req('GET', '/api/admin/summary');
  assert.equal(r.status, 401, 'deactivated staff session revoked');
  await owner.req('POST', '/api/admin/logout', {});
  r = await owner.req('GET', '/api/admin/summary');
  assert.equal(r.status, 401);
  assert.ok(staffCookie);
});

test('static site and security headers', async () => {
  const r = await fetch(BASE + '/');
  assert.equal(r.status, 200);
  const html = await r.text();
  assert.ok(html.includes('BSS'));
  const csp = r.headers.get('content-security-policy') || '';
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /script-src 'self'/);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  const a = await fetch(BASE + '/api/catalog');
  assert.match(a.headers.get('content-security-policy') || '', /default-src 'none'/);
});

test('owner can add a new product and archive it; photo upload is off without R2', async () => {
  owner.ip = freshIp(); await owner.login(OWNER);
  let r = await owner.req('POST', '/api/admin/products', { brand: 'Test brand', name: 'Staging test product', category: 'Креатин', description: 'Staging only.',
    variant: { sku: 'TEST-NEW-1', flavor: 'Unflavored', size_label: '100 g', price_mnt: 10000 } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const pid = r.data.id;
  const bad = new FormData(); bad.set('image', new Blob([new TextEncoder().encode('%PDF-1.4 test')], { type: 'application/pdf' }), 'x.pdf');
  r = await owner.req('POST', `/api/admin/products/${pid}/images`, bad);
  assert.ok(r.status === 415 || r.status === 503, 'pdf refused as product image');
  const fd = new FormData(); fd.set('image', new Blob([png()], { type: 'image/png' }), 'p.png'); fd.set('role', 'primary'); fd.set('alt', 'test');
  r = await owner.req('POST', `/api/admin/products/${pid}/images`, fd);
  assert.equal(r.status, 503, 'without an R2 MEDIA bucket, photo upload is switched off: ' + JSON.stringify(r.data));
  assert.equal(r.data.error, 'media_disabled');
  const me = await owner.req('GET', '/api/admin/me');
  assert.equal(me.data.media_upload, false, 'console is told photo upload is off');
  let cat = await api('GET', '/api/catalog');
  const p = cat.data.products.find(x => x.variants.some(v => v.sku === 'TEST-NEW-1'));
  assert.ok(p, 'new product listed');
  assert.equal(p.variants[0].purchasable, false, 'new product without stock is not purchasable');
  assert.equal((await fetch(BASE + '/media/receipts/1/x.png')).status, 404, 'media route never serves receipts');
  r = await owner.req('PATCH', `/api/admin/products/${pid}`, { status: 'archived' });
  assert.equal(r.status, 200);
  cat = await api('GET', '/api/catalog');
  assert.ok(!cat.data.products.find(x => x.variants.some(v => v.sku === 'TEST-NEW-1')), 'archived product hidden');
});
