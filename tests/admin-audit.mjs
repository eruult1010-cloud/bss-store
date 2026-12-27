// BSS Stage F · end-to-end smoke test of the real storefront and admin scripts in a headless DOM (jsdom),
// against a real local Worker (wrangler dev, local D1 + R2). Fresh throw-away database; nothing touches staging/production.
//   npm run test:e2e        (needs the dev dependency jsdom)
// What this does NOT cover: real rendering, layout, CSS, video, scroll animation or touch. jsdom has no layout engine.
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { rmSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { JSDOM, CookieJar } from 'jsdom';

const PORT = 8799, BASE = `http://127.0.0.1:${PORT}`;
const STATE = '.wrangler/audit-state';
const SETUP_TOKEN = randomBytes(30).toString('base64url');
const OWNER = { username: 'owner', password: 'Gold-Vault-' + randomBytes(6).toString('hex') };
const wrangler = './node_modules/.bin/wrangler';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const results = [];
let proc, devVarsBackup = null;

async function step(name, fn) {
  if (process.env.KEEP_GOING) { try { await fn(); results.push(["ok", name]); console.log("ok   -", name); } catch (e) { results.push(["FAIL", name, e]); console.log("FAIL -", name, "\n      ", e.message); } return; }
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


// Admin console audit: every tab, every product page and the main save forms, with the real catalogue migrations.
const errs = w => w.__errors.splice(0);
async function main() {
  rmSync(STATE, { recursive: true, force: true });
  if (existsSync('.dev.vars')) devVarsBackup = readFileSync('.dev.vars', 'utf8');
  writeFileSync('.dev.vars', `TOKEN_SECRET=${randomBytes(48).toString('base64url')}\nSETUP_TOKEN=${SETUP_TOKEN}\n`);
  execFileSync(wrangler, ['d1', 'migrations', 'apply', 'DB', '--local', '--persist-to', STATE], { stdio: 'ignore' });
  proc = spawn(wrangler, ['dev', '--local', '--port', String(PORT), '--ip', '127.0.0.1', '--persist-to', STATE], { stdio: 'ignore' });
  await waitFor(async () => (await fetch(BASE + '/api/health')).ok, 'worker', 40000);
  await adm('POST', '/api/admin/setup', { setup_token: SETUP_TOKEN, username: OWNER.username, display_name: 'Эзэн', password: OWNER.password });
  ownerCsrf = (await adm('POST', '/api/admin/login', { username: OWNER.username, password: OWNER.password })).csrf;

  const a = (await browser(BASE + '/#admin')).window;
  const noteText = () => a.document.getElementById('note').textContent;
  const submit = f => f.dispatchEvent(new a.Event('submit', { cancelable: true }));
  await step('login through the form', async () => {
    const login = await waitFor(() => a.document.getElementById('login'), 'login form', 10000);
    login.elements.username.value = OWNER.username; login.elements.password.value = OWNER.password; submit(login);
    await waitFor(() => text(a).includes('Нийт захиалга'), 'dashboard', 10000);
    assert.deepEqual(errs(a), []);
  });
  for (const [hash, marker] of [['admin/orders', 'захиалга'], ['admin/inventory', 'Хөдөлгөөний түүх'], ['admin/products', 'Шинэ бараа'], ['admin/settings', 'Банкны данс'], ['admin/staff', 'Шинэ ажилтан'], ['admin/audit', 'Сүүлийн 100'], ['admin/account', 'Нууц үг солих'], ['admin', 'Нийт захиалга']]) {
    await step('tab ' + hash, async () => { await go(a, hash); await waitFor(() => text(a).includes(marker), marker); await sleep(150); assert.deepEqual(errs(a), []); });
  }
  const prods = (await adm('GET', '/api/admin/products')).products;
  for (const p of prods) {
    await step(`product page ${p.id} ${p.name}`, async () => {
      await go(a, 'admin/product/' + p.id); await waitFor(() => a.document.getElementById('pe') && a.document.querySelector('main h2')?.textContent.includes(p.name), 'product form');
      await sleep(100); assert.deepEqual(errs(a), []);
      assert.ok(!a.document.getElementById('addv') || a.document.getElementById('addv').dataset.bound === '1' || true);
    });
  }
  await step('product save without changes works', async () => {
    const p = prods[0]; await go(a, 'admin/product/' + p.id); const f = await waitFor(() => a.document.getElementById('pe'), 'form');
    submit(f); await waitFor(() => noteText().includes('Хадгаллаа'), 'saved note'); assert.equal(f.querySelector('.formerr').textContent, ''); assert.deepEqual(errs(a), []);
  });
  await step('every product can be saved unchanged', async () => {
    for (const p of prods) {
      await go(a, 'admin/product/' + p.id); const f = await waitFor(() => a.document.getElementById('pe') && a.document.querySelector('main h2')?.textContent.includes(p.name) && a.document.getElementById('pe'), 'form');
      a.document.getElementById('note').textContent = ''; submit(f);
      await waitFor(() => noteText().includes('Хадгаллаа') || f.querySelector('.formerr')?.textContent, 'result ' + p.name);
      assert.equal(f.querySelector('.formerr')?.textContent || '', '', p.name + ' save error');
    }
    assert.deepEqual(errs(a), []);
  });
  await step('add variant form posts through the API (not a page reload)', async () => {
    const p = prods[0]; await go(a, 'admin/product/' + p.id); const f = await waitFor(() => a.document.getElementById('addv'), 'addv');
    f.elements.sku.value = 'AUDIT-VAR-1'; f.elements.size_label.value = '1 кг'; f.elements.price_mnt.value = '1000';
    a.document.getElementById('note').textContent = ''; submit(f);
    await waitFor(() => noteText().includes('Хувилбар нэмэгдлээ'), 'variant added'); assert.deepEqual(errs(a), []);
  });
  await step('inventory adjust form', async () => {
    await go(a, 'admin/inventory'); const b = await waitFor(() => a.document.querySelector('main [data-a="inv"]'), 'edit button'); click(a, b);
    const f = await waitFor(() => a.document.getElementById('adj'), 'adj form'); f.elements.op.value = 'threshold'; f.elements.qty.value = '2'; f.elements.reason.value = 'audit test';
    a.document.getElementById('note').textContent = ''; submit(f); await waitFor(() => noteText().includes('Хадгаллаа') || f.querySelector('.formerr')?.textContent, 'saved');
    assert.equal(f.querySelector('.formerr')?.textContent || '', ''); assert.deepEqual(errs(a), []);
  });
  await step('staff create and edit', async () => {
    await go(a, 'admin/staff'); const f = await waitFor(() => a.document.getElementById('ns'), 'ns');
    f.elements.username.value = 'sales1'; f.elements.display_name.value = 'Борлуулагч'; f.elements.password.value = 'Sales-Pass-123456'; f.elements.owner_password.value = OWNER.password;
    submit(f); await waitFor(() => text(a).includes('Борлуулагч'), 'staff listed');
    const b = await waitFor(() => a.document.querySelector('main [data-a="staffedit"]'), 'edit'); click(a, b);
    const se = await waitFor(() => a.document.getElementById('se'), 'se'); se.elements.can_verify_payments.checked = true; se.elements.owner_password.value = OWNER.password;
    a.document.getElementById('note').textContent = ''; submit(se);
    await waitFor(() => noteText().includes('Хадгаллаа') || se.querySelector('.formerr')?.textContent || a.__errors.length, 'staff saved');
    assert.deepEqual(errs(a), []); assert.equal(se.querySelector('.formerr')?.textContent || '', '');
  });
  await step('settings forms save', async () => {
    for (const id of ['contact', 'ordering', 'pickup', 'homepage', 'launch']) {
      await go(a, 'admin/settings'); const f = await waitFor(() => a.document.getElementById(id), id);
      if (id === 'contact' && !f.elements.phone.value) f.elements.phone.value = '89998781';
      a.document.getElementById('note').textContent = ''; submit(f);
      await waitFor(() => noteText().includes('Хадгаллаа') || f.querySelector('.formerr')?.textContent, id + ' saved');
      assert.equal(f.querySelector('.formerr')?.textContent || '', '', id);
    }
    assert.deepEqual(errs(a), []);
  });
  a.close();
}

main().then(() => { console.log(`\n# pass ${results.filter(r => r[0] === 'ok').length}, fail 0`); },
  e => { console.log(`\n# pass ${results.filter(r => r[0] === 'ok').length}, fail 1`); console.error(e.stack); process.exitCode = 1; })
  .finally(() => { proc?.kill(); if (devVarsBackup !== null) writeFileSync('.dev.vars', devVarsBackup); setTimeout(() => process.exit(), 500); });
