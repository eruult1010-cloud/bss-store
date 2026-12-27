// BSS Stage F · end-to-end smoke test of the real storefront and admin scripts in a headless DOM (jsdom),
// against a real local Worker (wrangler dev, local D1 + R2). Fresh throw-away database; nothing touches staging/production.
//   npm run test:e2e        (needs the dev dependency jsdom)
// What this does NOT cover: real rendering, layout, CSS, video, scroll animation or touch. jsdom has no layout engine.
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { rmSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { JSDOM, CookieJar } from 'jsdom';

const PORT = 8798, BASE = `http://127.0.0.1:${PORT}`;
const STATE = '.wrangler/e2e-state';
const SETUP_TOKEN = randomBytes(30).toString('base64url');
const OWNER = { username: 'owner', password: 'Gold-Vault-' + randomBytes(6).toString('hex') };
const wrangler = './node_modules/.bin/wrangler';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const results = [];
let proc, devVarsBackup = null;

async function step(name, fn) {
  try { await fn(); results.push(['ok', name]); console.log('ok   -', name); }
  catch (e) { results.push(['FAIL', name, e]); console.log('FAIL -', name, '\n      ', e.message); throw e; }
}
async function waitFor(fn, what, ms = 8000) {
  const t = Date.now();
  for (;;) { try { const v = await fn(); if (v) return v; } catch { /* keep waiting */ } if (Date.now() - t > ms) throw new Error('timeout waiting for ' + what); await sleep(60); }
}

// ---- server-side configuration (as the owner would do in the admin console) ----
let ownerCookie = '', ownerCsrf = '';
async function adm(method, path, body) {
  const headers = { 'CF-Connecting-IP': '10.77.0.1' };
  if (ownerCookie) headers.Cookie = ownerCookie;
  if (ownerCsrf && method !== 'GET') headers['X-CSRF-Token'] = ownerCsrf;
  if (body) headers['Content-Type'] = 'application/json';
  const r = await fetch(BASE + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const sc = r.headers.get('set-cookie'); if (sc) ownerCookie = sc.split(';')[0];
  const data = (r.headers.get('content-type') || '').includes('json') ? await r.json() : null;
  if (r.status >= 300) throw new Error(`${method} ${path} → ${r.status} ${JSON.stringify(data)}`);
  return data;
}

function browser(url) {
  const cookieJar = new CookieJar();
  return JSDOM.fromURL(url, {
    runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, cookieJar,
    beforeParse(w) {
      // jsdom has no fetch: bridge to Node fetch, sharing jsdom's cookie jar, sending Origin like a browser does on POST.
      w.fetch = async (input, opts = {}) => {
        const u = new URL(String(input), w.location.href);
        const headers = new Headers(opts.headers || {});
        const ck = cookieJar.getCookieStringSync(u.href); if (ck) headers.set('Cookie', ck);
        const method = (opts.method || 'GET').toUpperCase();
        if (method !== 'GET' && method !== 'HEAD') headers.set('Origin', w.location.origin);
        const r = await fetch(u, { method, headers, body: opts.body });
        for (const c of r.headers.getSetCookie()) cookieJar.setCookieSync(c, u.href);
        return r;
      };
      w.matchMedia = q => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
      w.IntersectionObserver = class { constructor(cb) { this.cb = cb; } observe(el) { this.cb([{ target: el, isIntersecting: true }]); } unobserve() {} disconnect() {} };
      w.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
      w.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); this.dispatchEvent(new w.Event('close')); };
      Object.defineProperty(w.HTMLDialogElement.prototype, 'open', { get() { return this.hasAttribute('open'); }, configurable: true });
      w.confirm = () => true;
      w.URL.createObjectURL = () => 'blob:e2e'; w.URL.revokeObjectURL = () => {};
      w.HTMLMediaElement.prototype.play = () => Promise.resolve();
      w.HTMLMediaElement.prototype.pause = () => {};
      w.HTMLMediaElement.prototype.load = () => {};
      w.scrollTo = () => {}; w.Element.prototype.scrollIntoView = () => {};
      Object.defineProperty(w.navigator, 'clipboard', { value: { writeText: async () => {} } });
      w.__errors = [];
      w.addEventListener('error', e => w.__errors.push(e.message || String(e.error)));
      w.addEventListener('unhandledrejection', e => w.__errors.push('unhandled: ' + (e.reason?.message || e.reason)));
    },
  });
}
const click = (w, el) => el.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }));
const go = async (w, hash) => { w.location.hash = hash; await sleep(50); };
const text = w => w.document.querySelector('main').textContent;

async function main() {
  rmSync(STATE, { recursive: true, force: true });
  if (existsSync('.dev.vars')) devVarsBackup = readFileSync('.dev.vars', 'utf8');
  writeFileSync('.dev.vars', `TOKEN_SECRET=${randomBytes(48).toString('base64url')}\nSETUP_TOKEN=${SETUP_TOKEN}\n`);
  execFileSync(wrangler, ['d1', 'migrations', 'apply', 'DB', '--local', '--persist-to', STATE], { stdio: 'ignore' });
  proc = spawn(wrangler, ['dev', '--local', '--port', String(PORT), '--ip', '127.0.0.1', '--persist-to', STATE], { stdio: 'ignore' });
  await waitFor(async () => (await fetch(BASE + '/api/health')).ok, 'worker', 40000);

  let w, ref;
  await step('closed store: homepage renders the 13 catalogue products and no demo items; checkout is closed', async () => {
    w = (await browser(BASE + '/')).window;
    await waitFor(() => w.document.querySelectorAll('#collection article, #collection .cardx').length >= 3, 'collection');
    const t = text(w);
    for (const s of ['Gold Standard 100% Whey', '100% Whey Protein', 'Micronized Creatine', '699,000 ₮', '199,000 ₮', '119,000 ₮', '89,000 ₮', 'Өөрийнхөө дараагийн түвшинд хүр']) assert.ok(t.includes(s), 'missing ' + s);
    for (const bad of ['Open Food Facts', 'Mass gainer']) assert.ok(!t.includes(bad), 'demo leftover ' + bad);
    for (const id of ['gold', 'tech', 'crea', 'compare', 'learn', 'about', 'delivery']) assert.ok(w.document.getElementById(id), 'section #' + id);
    assert.ok(w.document.querySelector('video'), 'hero video kept');
    assert.ok(t.includes('Онлайн захиалга'), 'closed-ordering notice shown');
    assert.deepEqual(w.__errors, []);
  });

  await step('closed store: product detail opens; no purchasable add-to-cart while stock is unconfirmed', async () => {
    await go(w, 'p/gold-standard-whey');
    await waitFor(() => text(w).includes('Double Rich Chocolate'), 'detail');
    assert.ok(!w.document.querySelector('main [data-act="buy"], main [data-act="add"]'), 'no add-to-cart for unconfirmed stock');
    assert.ok(text(w).includes('2.27') || text(w).includes('2,27'), 'advertised weight shown');
    w.close();
  });

  // owner configures through the API (the admin console uses the same endpoints; it is exercised further below)
  await adm('POST', '/api/admin/setup', { setup_token: SETUP_TOKEN, ...OWNER, display_name: 'Эзэн' });
  ownerCsrf = (await adm('POST', '/api/admin/login', OWNER)).csrf;
  await adm('PUT', '/api/admin/settings/bank', { bank_name: 'Туршилтын банк (staging)', account_holder: 'BSS staging', account_number: '000 111 222', instructions: 'Гүйлгээний утгад захиалгын дугаараа бичнэ үү.', password: OWNER.password });
  await adm('POST', '/api/admin/delivery-zones', { name: 'Улаанбаатар (staging)', fee_mnt: 5000, eta_text: '1-2 хоног', active: true });
  await adm('PUT', '/api/admin/settings/policies', { privacy: 'Staging privacy text, long enough for the checklist rule.', returns: 'Staging returns text, long enough for the checklist rule.', delivery: 'Staging delivery text.' });
  await adm('PUT', '/api/admin/settings/contact', { phone: '89998781', instagram: 'best_sellingstore_', confirmed: true });
  await adm('PUT', '/api/admin/settings/ordering', { reservation_hours: 24, reservation_confirmed: true, max_qty_per_item: 10, receipt_max_mb: 1, receipt_retention_days: 0 });
  const prods = await adm('GET', '/api/admin/products');
  for (const p of prods.products) for (const v of p.variants) {
    await adm('POST', `/api/admin/inventory/${v.id}`, { op: 'set', qty: 5, reason: 'Staging count' });
    await adm('PATCH', `/api/admin/products/${p.id}`, { variants: [{ id: v.id, spec_status: 'owner_confirmed' }] });
  }
  await adm('POST', '/api/admin/ordering', { live: true, password: OWNER.password, confirm: 'ИДЭВХЖҮҮЛЭХ' });

  await step('open store: add to cart, change quantity, cart total is correct', async () => {
    w = (await browser(BASE + '/#p/gold-standard-whey')).window;
    const add = await waitFor(() => w.document.querySelector('main [data-act="add"], main [data-act="buy"]'), 'add button');
    click(w, add);
    await waitFor(() => w.document.getElementById('count')?.textContent.trim() === '1', 'cart count 1');
    click(w, w.document.querySelector('[data-act="cart"]'));
    const plus = await waitFor(() => w.document.querySelector('dialog [data-act="plus"]'), 'cart panel');
    click(w, plus);
    await waitFor(() => w.document.querySelector('dialog').textContent.includes('1,398,000 ₮'), 'cart subtotal 2×699,000');
    assert.equal(JSON.parse(w.localStorage.getItem('bss3.cart') || '{}') && Object.values(JSON.parse(w.localStorage.getItem('bss3.cart'))).reduce((a, b) => a + b, 0), 2);
  });

  await step('checkout: Mongolian validation messages, then server quote with delivery fee', async () => {
    await go(w, 'checkout');
    const form = await waitFor(() => w.document.getElementById('checkout'), 'checkout form');
    await waitFor(() => w.document.getElementById('qsum').textContent.includes('1,403,000 ₮'), 'quote total 1,398,000 + 5,000');
    click(w, w.document.getElementById('place'));
    await sleep(100);
    form.requestSubmit ? form.requestSubmit() : form.dispatchEvent(new w.Event('submit', { cancelable: true }));
    await waitFor(() => w.document.getElementById('e-name').textContent.length > 0, 'name error');
    assert.match(w.document.getElementById('e-phone').textContent, /[А-Яа-яӨөҮү]/, 'phone error in Mongolian');
  });

  await step('checkout: places a real order and lands on the private tracking page with bank details', async () => {
    const f = w.document.getElementById('checkout');
    const set = (n, v) => { const el = f.elements[n]; el.value = v; el.dispatchEvent(new w.Event('input', { bubbles: true })); };
    set('name', 'Туршилт Хэрэглэгч'); set('phone', '99112233'); set('city', 'Улаанбаатар'); set('district', 'Сүхбаатар'); set('khoroo', '1-р хороо'); set('address', 'Туршилтын байр 1, тоот 2');
    f.elements.privacy.checked = true;
    f.dispatchEvent(new w.Event('submit', { cancelable: true }));
    await waitFor(() => w.location.hash.startsWith('#track/'), 'redirect to tracking', 10000);
    ref = w.location.hash.split('/')[1];
    await waitFor(() => text(w).includes('000 111 222'), 'bank account shown');
    const t = text(w);
    assert.ok(t.includes(ref) && t.includes('1,403,000 ₮') && t.includes('Туршилтын банк (staging)'), 'reference, total and bank on tracking page');
    assert.equal(w.document.querySelector('main p.status')?.textContent.trim(), 'Төлбөр хүлээгдэж буй', 'status label');
    assert.equal(w.localStorage.getItem('bss3.cart'), '{}', 'cart cleared');
  });

  await step('tracking: receipt upload goes through and the order waits for manual verification', async () => {
    const f = await waitFor(() => w.document.getElementById('payform'), 'payment form');
    const png = new Uint8Array([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 0x1F, 0x15, 0xC4, 0x89]);
    const file = new w.File([png], 'receipt.png', { type: 'image/png' });
    Object.defineProperty(f.elements.receipt, 'files', { value: Object.assign([file], { item: i => [file][i] }), configurable: true });
    f.elements.receipt.dispatchEvent(new w.Event('change', { bubbles: true }));
    f.elements.payer_name.value = 'Туршилт';
    f.dispatchEvent(new w.Event('submit', { cancelable: true }));
    await waitFor(() => text(w).includes('Илгээсэн төлбөрийн мэдэгдэл') || w.document.getElementById('e-receipt')?.textContent, 'submission result', 15000);
    assert.equal(w.document.getElementById('e-receipt')?.textContent || '', '', 'upload error shown');
    await waitFor(() => w.document.querySelector('main p.status')?.textContent.trim() === 'Төлбөр шалгаж буй', 'status payment under review');
    assert.ok(text(w).includes('баримттай'), 'submission listed with receipt: ' + text(w).slice(text(w).indexOf('Илгээсэн'), text(w).indexOf('Илгээсэн') + 200) + ' errs=' + w.__errors.join(';'));
    assert.notEqual(w.document.querySelector('main p.status').textContent.trim(), 'Төлбөр баталгаажсан', 'receipt did not auto-confirm payment');
  });

  await step('tracking: a wrong token shows no private data', async () => {
    await go(w, `track/${ref}/${'A'.repeat(43)}`);
    await sleep(800);
    assert.ok(!text(w).includes('99112233') && !text(w).includes('Туршилтын байр'), 'no customer data with a bad token');
    w.close();
  });

  await step('admin console: login, dashboard shows the order, receipt opens privately, manual payment confirm, status advance', async () => {
    const a = (await browser(BASE + '/#admin')).window;
    const login = await waitFor(() => a.document.getElementById('login'), 'login form', 10000);
    login.elements.username.value = OWNER.username; login.elements.password.value = OWNER.password;
    login.dispatchEvent(new a.Event('submit', { cancelable: true }));
    await waitFor(() => text(a).includes(ref), 'recent order on dashboard', 10000);
    assert.ok(text(a).includes('1,403,000') || text(a).includes('1 403 000'), 'order total');
    const link = [...a.document.querySelectorAll('main a[href^="#admin/order/"]')].find(x => x.textContent.includes(ref));
    assert.ok(link, 'order row links to the detail');
    a.location.hash = link.getAttribute('href').slice(1); await sleep(50);
    await waitFor(() => text(a).includes('Туршилт Хэрэглэгч') && a.document.getElementById('confirmPay'), 'order detail with confirm form', 8000);
    const view = a.document.querySelector('main [data-a="receipt"]');
    assert.ok(view, 'receipt is viewable by the owner');
    click(a, view);
    await waitFor(() => a.document.querySelector('#preview img.rcpt'), 'receipt preview loaded through the authenticated API');
    const cp = a.document.getElementById('confirmPay');
    cp.elements.note.value = 'e2e: staging гүйлгээ шалгав';
    cp.dispatchEvent(new a.Event('submit', { cancelable: true }));
    await waitFor(() => a.document.querySelector('main .st')?.textContent.trim() === 'Төлбөр баталгаажсан', 'order paid after manual confirmation', 8000);
    const prep = await waitFor(() => a.document.querySelector('main [data-a="advance"][data-to="preparing"]'), 'next status button');
    click(a, prep);
    await waitFor(() => a.document.querySelector('main .st')?.textContent.trim() === 'Бэлтгэж буй', 'order preparing', 8000);
    assert.deepEqual(a.__errors, []);
    a.location.hash = 'collection'; await sleep(200);
    a.close();
  });
}

main().then(() => { console.log(`\n# pass ${results.filter(r => r[0] === 'ok').length}, fail 0`); },
  e => { console.log(`\n# pass ${results.filter(r => r[0] === 'ok').length}, fail 1`); console.error(e.stack); process.exitCode = 1; })
  .finally(() => { proc?.kill(); if (devVarsBackup !== null) writeFileSync('.dev.vars', devVarsBackup); setTimeout(() => process.exit(), 500); });
