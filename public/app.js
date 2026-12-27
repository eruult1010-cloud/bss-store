'use strict';
// BSS storefront (Stage F). The server (Cloudflare Worker + D1) is the only source of prices, stock, orders and payments.
// localStorage keeps only device-local convenience data: cart, favourites and links to this device's own orders.
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const h = v => String(v ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const fmt = v => Number(v).toLocaleString('en-US', { maximumFractionDigits: 0 }) + ' ₮';
const fmt2 = v => Number(v).toLocaleString('en-US', { maximumFractionDigits: 2 }) + ' ₮';
const PREFIX = 'bss3.';
const read = (k, d) => { try { return JSON.parse(localStorage.getItem(PREFIX + k)) ?? d; } catch { return d; } };
const write = (k, v) => { try { localStorage.setItem(PREFIX + k, JSON.stringify(v)); return true; } catch { toast('Төхөөрөмж дээр хадгалж чадсангүй.'); return false; } };
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const main = $('main'), dialog = $('dialog');
let DATA = null, loadError = false;
let cart = read('cart', {}), fav = read('fav', []), myOrders = read('orders', []);
let nt;
function toast(t) { const n = $('#note'); n.textContent = t; n.classList.add('show'); clearTimeout(nt); nt = setTimeout(() => n.classList.remove('show'), 2800); }

// ---------- API ----------
async function api(path, { method = 'GET', body, headers = {} } = {}) {
  const opts = { method, headers: { ...headers }, credentials: 'same-origin' };
  if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
  let r;
  try { r = await fetch(path, opts); } catch { return { ok: false, status: 0, data: { error: 'network', message: 'Сүлжээний алдаа. Интернэт холболтоо шалгаад дахин оролдоно уу.' } }; }
  let data = {};
  try { data = await r.json(); } catch { /* empty */ }
  return { ok: r.ok, status: r.status, data };
}
async function loadCatalog(force = false) {
  if (DATA && !force) return DATA;
  const r = await api('api/catalog');
  if (!r.ok) { loadError = true; return null; }
  loadError = false; DATA = r.data;
  for (const sku of Object.keys(cart)) if (!variant(sku)) delete cart[sku];
  return DATA;
}
const S = () => DATA?.settings || { contact: { phone: '89998781', instagram: 'best_sellingstore_' }, homepage: {}, policies: {}, pickup: {}, ordering: { open: false }, zones: [] };
const products = () => DATA?.products || [];
const bySlug = slug => products().find(p => p.slug === slug);
function variant(sku) { for (const p of products()) for (const v of p.variants) if (v.sku === sku) return { ...v, product: p }; return null; }
const V = p => p.variants[0];
// Static Netlify build: no server, so orders are sent to Netlify Forms and staff check payment by hand.
const NETLIFY = window.BSS_NETLIFY === true;
const primary = p => p.images.find(i => i.role === 'primary') || p.images[0] || { src: 'assets/favicon.png', alt: p.name };
const gallery = p => p.images.filter(i => i !== primary(p));
const SCENE = { gold: '#gold', tech: '#tech', crea: '#crea' };
const linkP = p => '#p/' + encodeURIComponent(p.slug);
const ordering = () => !!S().ordering.open;
const phone = () => S().contact.phone || '89998781';
const totalQty = () => Object.values(cart).reduce((a, b) => a + b, 0);

// ---------- icons & small building blocks ----------
const paths = { heart: 'M12 21 3.8 13C-2 6.6 6 0 12 6.7 18 0 26 6.6 20.2 13Z', bag: 'M4 7h16l1 14H3L4 7ZM8 9V6a4 4 0 0 1 8 0v3', menu: 'M2 6h20M2 12h20M2 18h20', close: 'M5 5l14 14M5 19 19 5',
  plus: 'M4 12h16M12 4v16', minus: 'M4 12h16', pause: 'M8 5v14M16 5v14', play: 'M6 4l13 8-13 8Z', zoom: 'M20.5 20.5l-5-5 M17.5 10a7.5 7.5 0 1 0-15 0a7.5 7.5 0 1 0 15 0M6 10h8M10 6v8',
  copy: 'M9 8h11v13H9zM5 16H3V3h11v2', receipt: 'M5 3h14v18l-3-2-2 2-2-2-2 2-2-2-3 2ZM8 8h8M8 12h8M8 16h5', phone: 'M5 3h4l2 5-3 2a12 12 0 0 0 6 6l2-3 5 2v4a2 2 0 0 1-2 2A18 18 0 0 1 3 5a2 2 0 0 1 2-2', arrow: 'M4 12h15M13 6l6 6-6 6', check: 'M4 12l5 5L20 6', upload: 'M12 16V4M6 10l6-6 6 6M4 20h16' };
const icon = n => `<svg aria-hidden="true" viewBox="0 0 24 24" stroke="currentColor" stroke-width="${n === 'pause' ? 3 : 1.75}" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[n]}"/></svg>`;
const btn = (act, inner, cls = '', id = '', a = '') => `<button type="button" class="${cls}" data-act="${act}" data-id="${h(id)}" ${a}>${inner}</button>`;
const ib = (act, i, title, id = '', cls = '') => btn(act, icon(i), 'ib ' + cls, id, `aria-label="${h(title)}" title="${h(title)}"`);
const logo = `<a href="#home" class="logo" aria-label="BSS нүүр"><img src="assets/white.png" alt="" width="36" height="47">BSS</a>`;
const links = [['collection', 'Бүтээгдэхүүн'], ['compare', 'Харьцуулах'], ['learn', 'Зөвлөгөө'], ['about', 'Бидний тухай'], ['delivery', 'Хүргэлт'], ['contact', 'Холбоо барих']];
const LANDING = ['home', 'collection', 'gold', 'tech', 'crea', 'compare', 'learn', 'about', 'delivery', 'contact'];
const nav = () => links.map(([k, t]) => `<a href="#${k}">${t}</a>`).join('');
const stripes = '<i class="stripes" aria-hidden="true"></i>';
const heading = (s, action = '') => `<div class="heading"><h2>${stripes}${s}</h2>${action}</div>`;
const fold = (title, body, open = false) => `<details ${open ? 'open' : ''}><summary>${title}</summary><div>${body}</div></details>`;
const row = (a, b) => `<div class="line row"><span>${a}</span><b>${b}</b></div>`;
const empty = (t, a = '') => `<div class="empty">${t}${a}</div>`;
const telLink = (label = 'Утсаар лавлах', cls = 'outline lightline') => `<a class="${cls}" href="tel:${h(phone())}">${icon('phone')}${label}</a>`;
const soonNote = () => (S().homepage?.soldout_note || '').trim();
/* joins the non-empty parts with a middle dot, so a variant without a flavour doesn't print "M · · 1 ш" */
const dots = (...a) => a.filter(x => x !== '' && x != null).join(' · ');
const badge = v => `<span class="avail ${h(v.availability)}">${h(v.availability === 'out_of_stock' && soonNote() ? soonNote() : v.availability_label)}</span>`;
const specFlag = () => '';
const perServ = v => v.servings ? '≈ ' + fmt(Math.round(v.price_mnt / v.servings)) : '—';

function canBuy(v) { return ordering() && v.purchasable; }
function addBtn(p, full = false, cls = '') {
  const v = V(p);
  if (canBuy(v)) return btn('add', icon('bag') + (full ? ' Сагслах' : ''), (full ? 'primary ' : 'quick ') + cls, v.sku, `aria-label="Сагслах · ${h(p.name)}"`);
  if (full && v.availability === 'out_of_stock') return `<span class="primary soldout ${h(cls)}" aria-disabled="true">${h(soonNote() || v.availability_label)}</span>`;
  if (full) return telLink(v.availability === 'in_stock' ? 'Утсаар захиалах' : ordering() ? v.availability_label : 'Утсаар лавлах', 'primary ' + cls);
  return `<a class="quick" href="tel:${h(phone())}" aria-label="Утсаар лавлах · ${h(p.name)}" title="Утсаар лавлах">${icon('phone')}</a>`;
}
function imgTag(i, attrs = '', sizes = '') {
  const srcset = i.small ? `srcset="${h(i.small)} ${Math.round((i.width || 400) / 2)}w, ${h(i.src)} ${i.width || 400}w" sizes="${sizes || '(max-width:760px) 60vw, 30vw'}"` : '';
  return `<img src="${h(i.src)}" ${srcset} alt="${h(i.alt || '')}" ${i.width ? `width="${i.width}" height="${i.height}"` : ''} ${attrs}>`;
}

// ---------- chrome ----------
function chrome() {
  const s = S();
  $('header').innerHTML = `<div class="wrap bar">${ib('menu', 'menu', 'Цэс', '', 'mobile')}${logo}<nav aria-label="Үндсэн цэс">${nav()}</nav><div class="actions">
    <a class="ib" href="#orders" aria-label="Миний захиалга" title="Миний захиалга">${icon('receipt')}</a>${ib('favorites', 'heart', 'Хадгалсан бараа')}${btn('cart', icon('bag') + '<b id="count"></b>', 'ib bag', '', 'aria-label="Сагс"')}</div></div>`;
  const pol = s.policies || {};
  $('footer').innerHTML = `<section id="contact" class="wrap"><div>${logo}<p>Best Selling Store · Built for the next level.</p>
    <a href="tel:${h(phone())}">${h(phone())}</a>${s.contact.email ? `<a href="mailto:${h(s.contact.email)}">${h(s.contact.email)}</a>` : ''}
    ${s.contact.instagram ? `<a href="https://www.instagram.com/${encodeURIComponent(s.contact.instagram)}/" target="_blank" rel="noopener">Instagram · @${h(s.contact.instagram)}</a>` : ''}</div>
    <div><h3>Дэлгүүр</h3>${nav()}<a href="#orders">Миний захиалга</a></div>
    <div><h3>Мэдээлэл</h3>${fold('Хүргэлтийн нөхцөл', pol.delivery ? h(pol.delivery) : 'Хүргэлтийн нөхцөлийг дэлгүүр удахгүй нийтэлнэ. ' + h(phone()) + ' дугаараар лавлана уу.')}
    ${fold('Төлбөр', 'Зөвхөн банкны шилжүүлгээр. Захиалга үүсгэсний дараа данс, гүйлгээний утга харагдана. Ажилтан банкны гүйлгээг гараар шалгаж баталгаажуулна.')}
    ${fold('Буцаалт ба цуцлалт', pol.returns ? h(pol.returns) : 'Буцаалт, цуцлалтын журмыг дэлгүүр баталгаажуулсны дараа нийтэлнэ.')}
    ${fold('Нууцлал', pol.privacy ? h(pol.privacy) : 'Нууцлалын бодлогыг дэлгүүр баталгаажуулсны дараа нийтэлнэ.')}</div></section>
    <div class="wrap legal"><span>© ${new Date().getFullYear()} BSS · Best Selling Store</span><a href="credits.html" target="_blank" rel="noopener">Зураг, видео, фонтын эх сурвалж</a><a href="#admin">Ажилтны нэвтрэлт</a></div>`;
  update();
}
function update() {
  const c = $('#count'); if (c) c.textContent = totalQty() || '';
  $('header [data-act=favorites]')?.classList.toggle('active', !!fav.length);
  $$('[data-act=fav]').forEach(el => { const on = fav.includes(el.dataset.id); el.classList.toggle('active', on); el.setAttribute('aria-pressed', on); });
}

// ---------- home ----------
function heroGroups() {
  // The three original packs stay the first group; every other product follows, three per group, so the intro shows the whole range.
  const all = products(), first = ['gold', 'tech', 'crea'].map(k => all.find(p => p.experience === k)).filter(Boolean);
  const rest = all.filter(p => !first.includes(p)), list = first.concat(rest), out = [];
  if (!list.length) return out;
  for (let i = 0; i < list.length; i += 3) out.push([0, 1, 2].map(j => list[(i + j) % list.length]).filter((p, j, a) => a.indexOf(p) === j));
  return out;
}
function hero() {
  const hp = S().homepage || {}, groups = heroGroups();
  return `<section class="hero" aria-label="BSS"><picture><source media="(max-width:760px)" srcset="assets/portrait.webp"><img class="athlete" fetchpriority="high" src="assets/athlete.webp" alt=""></picture>
  <video muted playsinline loop preload="none" aria-hidden="true"></video>
  <div class="heroShade"></div><div class="wrap heroInner"><div class="copy"><div class="kicker">${stripes}${h(hp.kicker || 'BEST SELLING STORE')}</div>
  <h1><span><b>${h(hp.title || 'BUILT FOR THE')}</b></span><span><b>${h(hp.line || 'NEXT LEVEL.')}</b></span></h1>
  <p>${h(hp.subtitle || 'Өөрийнхөө дараагийн түвшинд хүр.')}</p><div class="ctas"><a class="primary" href="#collection">${icon('bag')}Бүтээгдэхүүн үзэх</a><a class="outline" href="#compare">Харьцуулах</a></div></div></div>
  <div class="lineup">${groups.map((g, n) => `<div class="lgroup${n ? '' : ' on first'}" ${n ? 'aria-hidden="true"' : ''}>${g.map((p, i) => `<a class="pack pack${i}" href="${SCENE[p.experience] || linkP(p)}" aria-label="${h(p.name)}" ${n ? 'tabindex="-1"' : ''}>${imgTag(primary(p), n ? 'loading="lazy"' : 'fetchpriority="high"', '(max-width:760px) 40vw, 18vw')}</a>`).join('')}</div>`).join('')}</div>
  ${groups.length > 1 ? `<div class="ldots" aria-hidden="true">${groups.map((g, n) => `<i class="${n ? '' : 'on'}"></i>`).join('')}</div>` : ''}
  <div class="player">${ib('film', 'pause', 'Хөдөлгөөн түр зогсоох')}<div><i></i></div></div>
  ${hp.promo ? `<div class="promo">${h(hp.promo)}</div>` : ''}</section>`;
}
function card(p) {
  const v = V(p), img = primary(p);
  const more = SCENE[p.experience] || linkP(p);
  return `<article class="card cardx ${h(p.experience || '')}"><div class="photo"><a href="${linkP(p)}" aria-label="${h(p.name)} дэлгэрэнгүй">${imgTag(img, 'loading="lazy"')}</a>${badge(v)}${ib('fav', 'heart', 'Хадгалах', p.slug)}</div>
  <div class="info"><small>${h(p.brand)}</small><a href="${linkP(p)}"><h3>${h(p.name)}</h3></a><div class="sub">${h(v.size_label)}${v.flavor ? ' · ' + h(v.flavor) : ''}</div>
  <div class="line"><strong class="price">${fmt(v.price_mnt)}</strong>${addBtn(p)}</div><a class="under" href="${more}">${SCENE[p.experience] ? 'Танилцуулга үзэх' : 'Дэлгэрэнгүй'} ${icon('arrow')}</a></div></article>`;
}
function orderingBanner() {
  if (ordering()) return '';
  return `<div class="closed wrap"><b>Онлайн захиалга удахгүй нээгдэнэ.</b><span>Захиалга, лавлагааг ${h(phone())} дугаараар авна.</span><a class="under" href="tel:${h(phone())}">Залгах</a></div>`;
}
function collection() {
  const ps = products().filter(p => p.featured).concat(products().filter(p => !p.featured));
  const cats = [...new Set(products().map(p => p.category).filter(Boolean))];
  const chips = cats.length > 1 ? `<div class="chips" role="group" aria-label="Ангилал">${btn('cat', 'Бүгд', 'chip on', '', 'aria-pressed="true"')}${cats.map(c => btn('cat', h(c), 'chip', c, 'aria-pressed="false"')).join('')}</div>` : '';
  return `<section class="wrap space" id="collection">${heading('BSS цуглуулга', `<span class="count">${ps.length} бүтээгдэхүүн</span>`)}
  <p class="lead">Уураг, жин нэмэгч, эрч хүч, сэргээлт, эрүүл мэнд, бэлтгэлийн хэрэгсэл. Бүтээгдэхүүн бүрийн үнэ, хэмжээ, амтыг ил тод харуулна.</p>
  ${chips}<div class="grid featured">${ps.map(p => card(p).replace('<article ', `<article data-cat="${h(p.category)}" `)).join('') || empty('Бүтээгдэхүүн удахгүй нэмэгдэнэ.')}</div></section>`;
}
function filterCat(c) {
  $$('#collection .chip').forEach(b => { const on = b.dataset.id === c; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
  let n = 0;
  $$('#collection .grid > article').forEach(a => { const show = !c || a.dataset.cat === c; a.hidden = !show; if (show) n++; });
  const cnt = $('#collection .count'); if (cnt) cnt.textContent = n + ' бүтээгдэхүүн';
}
const statCell = (n, l) => `<div><b>${n}</b><span>${l}</span></div>`;
const maskLine = (t, cls = '') => `<span class="mask ${cls}"><span>${t}</span></span>`;

function goldScene(p) {
  const v = V(p), img = primary(p);
  return `<section id="gold" class="scene-gold" data-pin aria-label="${h(p.name)}"><div class="pin"><div class="g-dark" aria-hidden="true"></div>
  <img class="g-flavor" src="assets/cat0.webp" alt="" loading="lazy" width="621" height="621"><div class="g-glow" aria-hidden="true"></div>
  <div class="wrap g-grid"><div class="g-copy"><div class="kicker">${stripes}${h(p.brand.toUpperCase())}</div>
  <h2>${maskLine('GOLD STANDARD')}${maskLine('<em>100% WHEY</em>')}</h2>
  <p class="g-flav">${maskLine(h(v.flavor))}</p>
  <div class="g-stats">${statCell(v.protein_g ? v.protein_g + ' г' : '—', 'Уураг / порц')}${statCell(v.servings || '—', 'Порц')}${statCell(h(v.size_label), 'Савлагаа')}</div>
  ${specFlag(v)}
  <div class="g-buy"><div><strong class="price">${fmt(v.price_mnt)}</strong>${badge(v)}</div>${addBtn(p, true)}<a class="under" href="${linkP(p)}">Дэлгэрэнгүй</a></div></div>
  <a class="g-pack" href="${linkP(p)}" aria-label="${h(p.name)} дэлгэрэнгүй">${imgTag(img, 'loading="lazy"', '(max-width:760px) 55vw, 30vw')}<span class="g-lens" aria-hidden="true"><img src="${h(img.src)}" alt="" loading="lazy"></span></a></div>
  <div class="g-progress" aria-hidden="true"></div></div></section>`;
}
function techScene(p) {
  const v = V(p), img = primary(p);
  return `<section id="tech" class="scene-tech" data-scene aria-label="${h(p.name)}"><div class="t-metal" aria-hidden="true"></div>
  <img class="t-gym" src="assets/chalk.webp" alt="" loading="lazy" width="1280" height="720"><div class="t-word" aria-hidden="true">100% WHEY · 100% WHEY ·</div>
  <div class="wrap t-grid"><div class="t-stage"><img class="t-choc" src="assets/cat3.webp" alt="" loading="lazy" width="621" height="621"><a class="t-pack" href="${linkP(p)}" aria-label="${h(p.name)} дэлгэрэнгүй">${imgTag(img, 'loading="lazy"', '(max-width:760px) 60vw, 28vw')}</a></div>
  <div class="t-copy"><div class="kicker">${stripes}${h(p.brand.toUpperCase())}</div><h2>100% WHEY<br><span>PROTEIN</span></h2>
  <p>${h(v.flavor)}</p><ul class="t-specs"><li><b>${h(v.size_label)}</b><span>Савлагааны жин</span></li><li><b>${v.protein_g ? v.protein_g + ' г' : '—'}</b><span>Уураг / порц</span></li><li><b>${v.servings || '—'}</b><span>Порц</span></li></ul>
  ${specFlag(v)}<div class="t-buy"><strong class="price">${fmt(v.price_mnt)}</strong>${badge(v)}</div><div class="t-actions">${addBtn(p, true)}<a class="under" href="${linkP(p)}">Дэлгэрэнгүй</a></div></div></div></section>`;
}
function creaScene(p) {
  const v = V(p), img = primary(p);
  const perServing = perServ(v);
  return `<section id="crea" class="scene-crea" data-scene aria-label="${h(p.name)}"><div class="c-dark" aria-hidden="true"></div><div class="c-grid-lines" aria-hidden="true"></div>
  <div class="wrap c-grid"><div class="c-copy"><div class="kicker">${stripes}${h(p.brand.toUpperCase())}</div><h2>MICRONIZED<br><span>CREATINE</span></h2>
  <p>${h(v.flavor)} · ${h(v.size_label)}</p>
  <dl class="c-specs"><div><dt>Цэвэр жин</dt><dd>${h(v.size_label)}</dd></div><div><dt>Порц</dt><dd>${v.servings || '—'}</dd></div><div><dt>Амт</dt><dd>${h(v.flavor)}</dd></div><div><dt>Нэг порцын үнэ</dt><dd>${perServing}</dd></div></dl>
  ${specFlag(v)}<div class="c-buy"><strong class="price">${fmt(v.price_mnt)}</strong>${badge(v)}${addBtn(p, true)}<a class="under" href="${linkP(p)}">Дэлгэрэнгүй</a></div></div>
  <div class="c-visual"><div class="c-macro"><img src="assets/cat1.webp" alt="Цагаан нунтаг" loading="lazy" width="621" height="621"></div><a class="c-pack" href="${linkP(p)}" aria-label="${h(p.name)} дэлгэрэнгүй">${imgTag(img, 'loading="lazy"', '(max-width:760px) 45vw, 22vw')}</a></div></div></section>`;
}
function facts(p) {
  const v = V(p);
  return { 'Брэнд': h(p.brand), 'Үнэ': `<strong class="price">${fmt(v.price_mnt)}</strong>`, 'Савлагаа': h(v.size_label), 'Амт': h(v.flavor) || '—',
    'Порц': v.servings || '—', 'Уураг / порц': v.protein_g ? v.protein_g + ' г' : '—',
    'Нэг порцын үнэ': perServ(v), 'Төрөл': h(p.category), 'Үлдэгдэл': badge(v), '': addBtn(p, true) };
}
function compareSection() {
  const ps = products();
  if (!ps.length) return '';
  const keys = Object.keys(facts(ps[0]));
  return `<section class="wrap space" id="compare">${heading('Харьцуулах')}<p class="lead">Нэг порцын үнэ = савлагааны үнэ ÷ порцын тоо.</p>
  <div class="table compare"><table><thead><tr><th scope="col">Үзүүлэлт</th>${ps.map(p => `<th scope="col"><a href="${linkP(p)}">${imgTag(primary(p), 'loading="lazy"')}${h(p.name)}</a></th>`).join('')}</tr></thead>
  <tbody>${keys.map(k => `<tr><th scope="row">${k}</th>${ps.map(p => `<td>${facts(p)[k]}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
  <div class="cmpCards">${ps.map(p => { const f = facts(p); return `<article class="cmpCard ${h(p.experience || '')}"><a class="cmpHead" href="${linkP(p)}">${imgTag(primary(p), 'loading="lazy"')}<span><small>${f['Брэнд']}</small><b>${h(p.name)}</b>${f['Үнэ']}</span></a>
  <dl>${keys.filter(k => k && k !== 'Брэнд' && k !== 'Үнэ').map(k => `<div><dt>${k}</dt><dd>${f[k]}</dd></div>`).join('')}</dl><div class="cmpBuy">${f['']}</div></article>`; }).join('')}</div></section>`;
}
function learn() {
  return `<section class="learn" id="learn"><div class="wrap"><div><div class="kicker">${stripes} BSS GUIDE</div><h2>Сонголтоо хийхээс өмнө</h2><p>Ерөнхий мэдээлэл. Эрүүл мэндийн асуудал, харшил, жирэмслэлт, эм хэрэглэж байгаа бол эмчтэйгээ зөвлөнө үү.</p></div><div>
  ${fold('Whey protein гэж юу вэ?', 'Сүүний уургийн нэг төрөл. Бяслаг хийхэд ялгардаг шар сүүг шүүж, хатаан нунтагладаг. Сүүний харшилтай бол шошго дээрх харшил үүсгэгчийг шалгаарай.', true)}
  ${fold('Креатин гэж юу вэ?', 'Креатин нь бие махбодод, ялангуяа булчинд байдаг нэгдэл бөгөөд булчингийн энергийн солилцоонд оролцдог. Креатин моногидрат нь нэмэлт бүтээгдэхүүний нэг хэлбэр юм.')}
  ${fold('Шошгыг хэрхэн унших вэ?', 'Serving size нь нэг порцын хэмжээ, servings per container нь нийт порцын тоо. Нэг порцод ногдох уургийн хэмжээг 100 граммд ногдох хэмжээтэй андуурч болохгүй. Найрлага, харшил үүсгэгч, зааврыг савлагаанаас шалгаарай.')}
  ${fold('Нэг порцын үнийг яаж тооцох вэ?', 'Савлагааны үнийг нийт порцын тоонд хуваана. Жишээ нь 699,000 ₮ ÷ 74 ≈ 9,446 ₮. Өөр хэмжээтэй порцыг харьцуулахдаа нэг порцын жин, уургийн хэмжээг давхар хараарай.')}
  </div></div></section>`;
}
function about() {
  return `<section id="about"><div class="wrap"><div class="kicker">${stripes}BSS</div><h2>Бидний тухай</h2><p>BSS буюу Best Selling Store нь спортын нэмэлт тэжээлийн дэлгүүр. Бид цөөн, баталгаатай бүтээгдэхүүнийг үнэ, хэмжээ, амтыг нь ил тод харуулан санал болгоно.</p><a href="tel:${h(phone())}" class="primary">${icon('phone')}${h(phone())}</a></div></section>`;
}
function deliverySection() {
  const s = S(), zones = s.zones || [];
  const steps = ['Сагслаад хүргэлтийн мэдээллээ бөглөнө', 'Захиалгын дугаар, төлөх дүн, данс харагдана', 'Банкны аппликэйшнээрээ шилжүүлж, гүйлгээний утгад захиалгын дугаараа бичнэ', 'Баримтаа захиалгын хуудсаар илгээнэ', 'Ажилтан гүйлгээг шалгаж баталгаажуулаад хүргэлтэд гаргана'];
  return `<section class="wrap space" id="delivery">${heading('Хүргэлт ба захиалга')}<div class="deliver"><ol class="steps">${steps.map((t, i) => `<li><b>0${i + 1}</b><span>${t}</span></li>`).join('')}</ol>
  <div class="paper"><h3>Хүргэлтийн бүс ба төлбөр</h3>${zones.length ? zones.map(z => row(h(z.name) + (z.eta_text ? `<small>${h(z.eta_text)}</small>` : ''), z.fee_mnt ? fmt(z.fee_mnt) : 'Үнэгүй')).join('') : '<p>Хүргэлтийн бүс, төлбөрийг дэлгүүр удахгүй нийтэлнэ.</p>'}
  ${s.pickup?.enabled ? row('Дэлгүүрээс өөрөө авах', 'Үнэгүй') + (s.pickup.details ? `<p>${h(s.pickup.details)}</p>` : '') : ''}
  ${s.policies?.delivery ? `<p>${h(s.policies.delivery)}</p>` : ''}<p class="muted">Төлбөр зөвхөн банкны шилжүүлгээр. Баримт илгээсэн ч ажилтан шалгаж баталгаажуулах хүртэл төлбөр «шалгаж буй» төлөвтэй байна.</p>
  ${ordering() ? '' : `<p class="notice">Онлайн захиалга удахгүй нээгдэнэ. Одоогоор ${h(phone())} дугаараар захиалга авна.</p>`}</div></div></section>`;
}
function home() {
  const ps = products(), byExp = k => ps.find(p => p.experience === k);
  main.innerHTML = hero() + orderingBanner() + collection() + (byExp('gold') ? goldScene(byExp('gold')) : '') + (byExp('tech') ? techScene(byExp('tech')) : '') +
    (byExp('crea') ? creaScene(byExp('crea')) : '') + compareSection() + learn() + about() + deliverySection();
  startMotion();
}

// ---------- product detail ----------
let q = 1, pi = 0, photos = [];
function detail(p) {
  const v = V(p);
  q = 1; pi = 0;
  // Product pages show the cut-out packshot on the light background; the original dark photos (-scene) are left out.
  photos = [primary(p), ...gallery(p).filter(i => !/-scene\.webp$/.test(i.src))];
  const others = products().filter(x => x !== p);
  main.innerHTML = `<section class="wrap space detail">${btn('back', 'Буцах', 'under')}<div class="split"><div><button class="big" data-act="zoom" aria-label="Томруулж харах">${imgTag(photos[0], 'id="product"', '(max-width:760px) 90vw, 45vw')}${icon('zoom')}</button>
  <div class="thumbs">${photos.map((i, n) => btn('photo', `<img src="${h(i.small || i.src)}" alt="${h(i.alt)}">`, n === 0 ? 'chosen' : '', n, `aria-label="Зураг ${n + 1}"`)).join('')}</div></div>
  <div><div class="line"><small>${h(p.brand)} · ${h(p.category)}</small>${ib('fav', 'heart', 'Хадгалах', p.slug)}</div><h2>${h(p.name)}</h2><strong class="price">${fmt(v.price_mnt)}</strong> ${badge(v)}
  <p>${h(p.description)}</p>${row('Хэмжээ', h(v.size_label))}${v.flavor ? row('Амт', h(v.flavor)) : ''}${v.servings ? row('Порц', v.servings) : ''}${v.protein_g ? row('Уураг / порц', v.protein_g + ' г') : ''}${v.servings ? row('Нэг порцын үнэ', perServ(v)) : ''}
  ${p.spec_note ? `<p class="notice small">${h(p.spec_note)}</p>` : ''}
  ${canBuy(v) ? `<div class="line controls"><div id="quantity">${qtyCtl(1, '')}</div><small>${v.max_qty <= 3 ? 'Үлдсэн цөөн' : ''}</small></div>` : ''}
  <div class="purchase">${addBtn(p, true)}${canBuy(v) ? btn('buy', 'Шууд захиалах', 'primary dark', v.sku) : ''}</div>
  ${fold('Хэрэглэх заавар', `<p>${h(p.usage_note || 'Савлагаан дээрх заавар, найрлага, анхааруулгыг шалгана уу.')}</p>`)}
  ${p.source_url ? fold('Үйлдвэрлэгчийн мэдээлэл', `<p>Үйлдвэрлэгчийн албан ёсны мэдээлэл.</p><a class="under" target="_blank" rel="noopener noreferrer" href="${h(p.source_url)}">Үйлдвэрлэгчийн хуудас</a>`) : ''}
  </div></div></section>${others.length ? `<section class="wrap space">${heading('Бусад бүтээгдэхүүн')}<div class="grid featured">${others.map(card).join('')}</div></section>` : ''}`;
  document.title = p.name + ' · BSS';
}
const qtyCtl = (n, id) => `<div class="qty">${ib('minus', 'minus', 'Хасах', id)}<span aria-live="polite">${n}</span>${ib('plus', 'plus', 'Нэмэх', id)}</div>`;

// ---------- panels ----------
function openPanel(title, body, kind = '') {
  dialog.className = kind; dialog.setAttribute('aria-label', title);
  dialog.innerHTML = `<div class="panel"><div class="line top"><h3>${h(title)}</h3>${ib('close', 'close', 'Хаах')}</div>${body}</div>`;
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
}
dialog.addEventListener('click', e => { if (e.target === dialog) dialog.close(); });
const tiny = (p, extra = '') => `<div class="tiny"><a href="${linkP(p)}"><img src="${h(primary(p).small || primary(p).src)}" alt=""></a><div><a href="${linkP(p)}"><b>${h(p.name)}</b></a><small>${h(V(p).size_label)} · ${fmt(V(p).price_mnt)}</small>${extra}</div></div>`;
function favorites() {
  const ps = fav.map(bySlug).filter(Boolean);
  openPanel('Хадгалсан бараа', ps.map(p => tiny(p, addBtn(p, true) + ib('fav', 'close', 'Хасах', p.slug))).join('') || empty('Хадгалсан бараа алга.', '<a class="under" href="#collection">Бүтээгдэхүүн үзэх</a>'), 'favorites');
}
const lines = () => Object.entries(cart).map(([sku, n]) => ({ v: variant(sku), n })).filter(x => x.v);
const subtotal = () => lines().reduce((a, x) => a + x.n * x.v.price_mnt, 0);
function setQty(sku, n) {
  const v = variant(sku);
  if (!v) return false;
  const max = canBuy(v) ? v.max_qty : 0;
  if (n > max && n > (cart[sku] || 0)) { toast(max ? `Энэ барааг хамгийн ихдээ ${max} ширхэг захиалах боломжтой.` : 'Энэ бараа одоогоор захиалах боломжгүй.'); return false; }
  if (n > 0) cart[sku] = n; else delete cart[sku];
  write('cart', cart); update(); return true;
}
function cartPanel() {
  const ls = lines();
  const warn = ls.filter(x => !canBuy(x.v) || x.n > x.v.max_qty);
  openPanel('Сагс (' + totalQty() + ')', ls.length ? ls.map(x => tiny(x.v.product, `${!canBuy(x.v) ? `<small class="err">${h(ordering() ? x.v.availability_label : 'Онлайн захиалга идэвхгүй')}</small>` : ''}<div class="line">${qtyCtl(x.n, x.v.sku)}${ib('remove', 'close', 'Устгах', x.v.sku)}</div>`)).join('') +
    `<div class="summary">${row('Барааны дүн', fmt(subtotal()))}<small>Хүргэлтийн төлбөрийг дараагийн алхамд бүсээс хамааран тооцно. Эцсийн үнийг сервер баталгаажуулна.</small>
    ${ordering() ? (warn.length ? '<p class="notice">Сагсанд захиалах боломжгүй бараа байна. Тоог засна уу.</p>' : '<a class="primary" href="#checkout">Захиалах</a>') : `<p class="notice">Онлайн захиалга одоогоор идэвхгүй.</p>${telLink('Утсаар лавлах', 'primary')}`}
    ${btn('close', 'Үргэлжлүүлэн үзэх', 'under')}</div>` : empty('Сагс хоосон байна.', '<a class="under" href="#collection">Бүтээгдэхүүн үзэх</a>'), 'cart');
}
function policyPanel(key) {
  const titles = { privacy: 'Нууцлалын мэдэгдэл', returns: 'Буцаалт ба цуцлалт', delivery: 'Хүргэлтийн нөхцөл' };
  const text = S().policies?.[key];
  openPanel(titles[key] || 'Мэдээлэл', text ? `<div class="policy">${h(text).replace(/\n/g, '<br>')}</div>` : `<p>Энэ талаар ${h(phone())} дугаараас лавлана уу.</p>`);
}

// ---------- checkout ----------
const FIELD_LABEL = { name: 'Овог, нэр', phone: 'Утасны дугаар', email: 'Имэйл', city: 'Хот / аймаг', district: 'Дүүрэг / сум', khoroo: 'Хороо / баг', address: 'Дэлгэрэнгүй хаяг', note: 'Нэмэлт тайлбар' };
const ERR = { required: 'бөглөнө үү', too_short: 'хэт богино байна', too_long: 'хэт урт байна', invalid_format: 'буруу байна' };
let quoteState = null, submitting = false;
function input(name, label, attrs = '', type = 'text', hint = '') {
  return `<label for="f-${name}">${label}${hint ? `<small>${hint}</small>` : ''}<input id="f-${name}" name="${name}" type="${type}" ${attrs} aria-describedby="e-${name}"><span class="ferr" id="e-${name}"></span></label>`;
}
function checkout() {
  const s = S();
  if (!lines().length) { main.innerHTML = `<section class="wrap space">${empty('Сагс хоосон байна.', '<a class="primary" href="#collection">Бүтээгдэхүүн үзэх</a>')}</section>`; return; }
  if (!ordering()) { main.innerHTML = `<section class="wrap space receipt"><h2>Онлайн захиалга удахгүй нээгдэнэ</h2><p>Одоогоор захиалгыг ${h(phone())} дугаараар утсаар авч байна.</p>${telLink('Залгах', 'primary')}</section>`; return; }
  const draft = read('draft', {});
  const zones = s.zones || [];
  main.innerHTML = `<section class="wrap space checkout">${heading('Захиалга')}
  <form class="split" id="checkout" novalidate><div class="stack">
  <fieldset><legend>Хүлээн авагч</legend>${input('name', FIELD_LABEL.name, 'required maxlength="80" autocomplete="name"')}
  ${input('phone', FIELD_LABEL.phone, 'required inputmode="numeric" maxlength="8" pattern="[5-9][0-9]{7}" autocomplete="tel-national" placeholder="99112233"', 'tel', '8 оронтой')}
  ${input('email', FIELD_LABEL.email, 'maxlength="254" autocomplete="email" inputmode="email"', 'email', 'Заавал биш')}</fieldset>
  <fieldset><legend>Хүлээн авах хэлбэр</legend><div class="choices">
  <label class="choice"><input type="radio" name="method" value="delivery" checked> Хүргэлт</label>
  ${s.pickup?.enabled ? `<label class="choice"><input type="radio" name="method" value="pickup"> Дэлгүүрээс өөрөө авах</label>` : ''}</div>
  ${s.pickup?.enabled && s.pickup.details ? `<p class="muted pickupInfo" hidden>${h(s.pickup.details)}</p>` : ''}
  <div id="address" class="stack"><label for="f-zone">Хүргэлтийн бүс<select id="f-zone" name="zone" required aria-describedby="e-zone">${zones.length ? zones.map(z => `<option value="${z.id}">${h(z.name)} · ${z.fee_mnt ? fmt(z.fee_mnt) : 'Үнэгүй'}</option>`).join('') : '<option value="">Хүргэлтийн бүс тохируулаагүй</option>'}</select><span class="ferr" id="e-zone"></span></label>
  <div class="two">${input('city', FIELD_LABEL.city, 'required maxlength="60" list="cities" autocomplete="address-level1"')}${input('district', FIELD_LABEL.district, 'required maxlength="60" autocomplete="address-level2"')}</div>
  ${input('khoroo', FIELD_LABEL.khoroo, 'required maxlength="40"')}
  <label for="f-address">${FIELD_LABEL.address}<small>Байр, орц, давхар, тоот, тэмдэгт газар</small><textarea id="f-address" name="address" required minlength="5" maxlength="300" autocomplete="street-address" aria-describedby="e-address"></textarea><span class="ferr" id="e-address"></span></label></div>
  <datalist id="cities"><option value="Улаанбаатар"></datalist>
  <label for="f-note">${FIELD_LABEL.note}<small>Заавал биш</small><textarea id="f-note" name="note" maxlength="500"></textarea></label></fieldset></div>
  <div class="paper sticky"><h3>Таны захиалга</h3><div id="qlines"></div><div id="qsum"></div><div id="qwarn"></div>
  <label class="check consent"><input type="checkbox" name="privacy" required> <span>Миний мэдээллийг захиалга хүргэх, төлбөр шалгах зорилгоор ашиглахыг зөвшөөрч, ${btn('policy', 'нууцлалын мэдэгдэл', 'link', 'privacy')}-тэй танилцсан.</span></label><span class="ferr" id="e-privacy"></span>
  <p class="muted">Төлбөр: зөвхөн банкны шилжүүлэг. Захиалга үүссэний дараа данс, гүйлгээний утга харагдана. ${btn('policy', 'Буцаалтын нөхцөл', 'link', 'returns')}</p>
  <button class="primary" id="place" type="submit">Захиалга баталгаажуулах</button>${btn('cart', 'Сагс засах', 'under')}</div></form></section>`;
  const form = $('#checkout');
  for (const [k, v] of Object.entries(draft)) if (form.elements[k] && form.elements[k].type !== 'radio' && form.elements[k].type !== 'checkbox') form.elements[k].value = v;
  if (draft.method && form.querySelector(`[name=method][value="${draft.method}"]`)) form.querySelector(`[name=method][value="${draft.method}"]`).checked = true;
  const sync = () => {
    const pickup = form.elements.method.value === 'pickup';
    $('#address').hidden = pickup; $$('input,select,textarea', $('#address')).forEach(el => el.disabled = pickup);
    const pi = $('.pickupInfo'); if (pi) pi.hidden = !pickup;
  };
  form.addEventListener('change', e => { sync(); saveDraft(form); if (['method', 'zone'].includes(e.target.name)) refreshQuote(); });
  form.addEventListener('input', e => { saveDraft(form); clearErr(e.target.name); });
  form.addEventListener('submit', e => { e.preventDefault(); placeOrder(form); });
  sync(); refreshQuote();
}
function saveDraft(form) {
  const d = Object.fromEntries(new FormData(form));
  delete d.privacy;
  write('draft', d);
}
function clearErr(name) { const e = $('#e-' + name); if (e) e.textContent = ''; $('#f-' + name)?.removeAttribute('aria-invalid'); }
function setErr(name, msg) {
  const e = $('#e-' + name); if (e) e.textContent = msg;
  const f = $('#f-' + name); if (f) { f.setAttribute('aria-invalid', 'true'); }
}
function payload(form) {
  const d = Object.fromEntries(new FormData(form));
  const method = d.method === 'pickup' ? 'pickup' : 'delivery';
  return {
    items: lines().map(x => ({ sku: x.v.sku, qty: x.n })),
    delivery: { method, zone_id: method === 'delivery' ? Number(d.zone) || null : null },
    customer: { name: d.name || '', phone: (d.phone || '').replace(/[\s-]/g, ''), email: d.email || '', city: method === 'delivery' ? d.city || '' : '', district: method === 'delivery' ? d.district || '' : '',
      khoroo: method === 'delivery' ? d.khoroo || '' : '', address: method === 'delivery' ? d.address || '' : '', note: d.note || '' },
    privacy_accepted: !!form.elements.privacy.checked,
  };
}
let quoteSeq = 0;
async function refreshQuote() {
  const form = $('#checkout'); if (!form) return;
  const p = payload(form), seq = ++quoteSeq;
  $('#place').disabled = true;
  const r = NETLIFY ? localQuote(p) : await api('api/quote', { method: 'POST', body: { items: p.items, delivery: p.delivery } });
  if (seq !== quoteSeq || !$('#checkout')) return;
  if (!r.ok) { $('#qwarn').innerHTML = `<p class="notice err">${h(r.data.message || 'Үнийн мэдээлэл авч чадсангүй.')}</p>`; return; }
  showQuote(r.data);
}
function showQuote(qd, changedMsg = '') {
  quoteState = qd;
  const prev = Object.fromEntries(lines().map(x => [x.v.sku, x.v.price_mnt]));
  $('#qlines').innerHTML = qd.lines.map(l => `<div class="tiny"><div><b>${h(l.name)}</b><small>${h(dots(l.size_label, l.flavor, l.qty + ' ш × ' + fmt(l.unit_price_mnt)))}</small></div><b>${fmt(l.line_total_mnt)}</b></div>`).join('');
  $('#qsum').innerHTML = row('Барааны дүн', fmt(qd.subtotal_mnt)) + row(qd.method === 'pickup' ? 'Өөрөө авах' : 'Хүргэлт', qd.delivery_fee_mnt ? fmt(qd.delivery_fee_mnt) : 'Үнэгүй') + `<div class="line row total"><span>Нийт төлөх</span><b>${fmt(qd.total_mnt)}</b></div>`;
  const issues = (qd.issues || []).map(i => i.code === 'insufficient' ? `${h(i.name)}: үлдэгдэл ${i.available} ширхэг` : i.code === 'zone_required' ? 'Хүргэлтийн бүсээ сонгоно уу' : i.code === 'pickup_disabled' ? 'Өөрөө авах боломжгүй' : `${h(i.name || i.sku)}: захиалах боломжгүй`);
  const priceDiff = qd.lines.some(l => prev[l.sku] !== undefined && prev[l.sku] !== l.unit_price_mnt);
  $('#qwarn').innerHTML = (changedMsg ? `<p class="notice warn">${h(changedMsg)}</p>` : '') + (priceDiff ? '<p class="notice warn">Зарим барааны үнэ шинэчлэгдсэн. Дээрх шинэ дүнг шалгана уу.</p>' : '') + (issues.length ? `<p class="notice err">${issues.join('<br>')}</p>` : '');
  $('#place').disabled = !!issues.length;
  $('#place').textContent = issues.length ? 'Сагсаа засна уу' : `${fmt(qd.total_mnt)} · Захиалга баталгаажуулах`;
}
function validate(form) {
  let ok = true, first = null;
  const p = payload(form), c = p.customer;
  const need = (k, cond, msg) => { if (!cond) { setErr(k, msg); ok = false; first = first || k; } else clearErr(k); };
  need('name', c.name.trim().length >= 2, 'Овог, нэрээ бичнэ үү.');
  need('phone', /^[5-9][0-9]{7}$/.test(c.phone), '8 оронтой утасны дугаар оруулна уу (жишээ нь 99112233).');
  need('email', !c.email || /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(c.email), 'Имэйл хаяг буруу байна.');
  if (p.delivery.method === 'delivery') {
    need('zone', !!p.delivery.zone_id, 'Хүргэлтийн бүсээ сонгоно уу.');
    need('city', c.city.trim().length >= 1, 'Хот эсвэл аймгаа бичнэ үү.');
    need('district', c.district.trim().length >= 1, 'Дүүрэг эсвэл сумаа бичнэ үү.');
    need('khoroo', c.khoroo.trim().length >= 1, 'Хороо эсвэл багаа бичнэ үү.');
    need('address', c.address.trim().length >= 5, 'Хүргэх хаягаа дэлгэрэнгүй бичнэ үү.');
  }
  if (!p.privacy_accepted) { $('#e-privacy').textContent = 'Үргэлжлүүлэхийн тулд нууцлалын мэдэгдэлтэй танилцсанаа баталгаажуулна уу.'; ok = false; first = first || 'privacy'; } else $('#e-privacy').textContent = '';
  if (first) (form.elements[first] || $('#f-' + first))?.focus?.();
  return ok;
}
function idemKey(p) {
  const sig = JSON.stringify({ items: p.items, delivery: p.delivery, customer: p.customer });
  let s; try { s = JSON.parse(sessionStorage.getItem(PREFIX + 'idem') || 'null'); } catch { s = null; }
  if (!s || s.sig !== sig) {
    const b = crypto.getRandomValues(new Uint8Array(18));
    s = { sig, key: btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') };
    try { sessionStorage.setItem(PREFIX + 'idem', JSON.stringify(s)); } catch { /* still unique for this attempt */ }
  }
  return s.key;
}
async function placeOrder(form) {
  if (submitting) return;
  if (!validate(form) || !quoteState) return;
  const p = payload(form);
  const key = idemKey(p);
  submitting = true;
  const b = $('#place'); b.disabled = true; b.textContent = 'Илгээж байна…'; b.setAttribute('aria-busy', 'true');
  if (NETLIFY) {
    const r = await netlifyOrder(p);
    submitting = false; b.removeAttribute('aria-busy');
    if (r.ok) { cart = {}; write('cart', cart); write('draft', {}); location.replace('#done/' + r.ref); return; }
    b.disabled = false; b.textContent = `${fmt(quoteState.total_mnt)} · Захиалга баталгаажуулах`;
    toast(r.message); return;
  }
  const r = await api('api/orders', { method: 'POST', body: { ...p, expected_total: quoteState.total_mnt }, headers: { 'Idempotency-Key': key } });
  submitting = false; b.removeAttribute('aria-busy');
  if (r.ok) {
    myOrders = [{ ref: r.data.reference, token: r.data.token, total: r.data.total_mnt, at: new Date().toISOString() }, ...myOrders.filter(o => o.ref !== r.data.reference)].slice(0, 30);
    write('orders', myOrders);
    cart = {}; write('cart', cart); write('draft', {}); try { sessionStorage.removeItem(PREFIX + 'idem'); } catch { /* ignore */ }
    location.replace(`#track/${r.data.reference}/${r.data.token}`);
    return;
  }
  const d = r.data || {};
  if (d.error === 'price_changed' || d.error === 'cart_changed' || d.error === 'out_of_stock') {
    await loadCatalog(true);
    showQuote(d.quote, d.message || 'Сагс шинэчлэгдсэн.');
    if (d.error === 'price_changed') { $('#place').disabled = false; }
    return;
  }
  b.disabled = false; b.textContent = `${fmt(quoteState.total_mnt)} · Захиалга баталгаажуулах`;
  if (d.field) { setErr(d.field === 'zone_id' ? 'zone' : d.field, `${FIELD_LABEL[d.field] || d.field} ${ERR[d.error] || 'буруу байна'}.`); return; }
  if (d.error === 'privacy_required') { $('#e-privacy').textContent = d.message; return; }
  if (d.error === 'ordering_closed') { await loadCatalog(true); render(true); toast(d.message); return; }
  toast(d.message || (r.status === 429 ? 'Хэт олон оролдлого. Түр хүлээгээд дахин оролдоно уу.' : 'Захиалга илгээж чадсангүй. Дахин оролдоно уу.'));
}

// ---------- Netlify Forms orders (static build only) ----------
function localQuote(p) {
  const zone = (S().zones || []).find(z => z.id === p.delivery.zone_id);
  const ls = p.items.map(it => {
    const v = variant(it.sku);
    return { sku: it.sku, name: v.product.name, size_label: v.size_label, flavor: v.flavor, qty: it.qty, unit_price_mnt: v.price_mnt, line_total_mnt: v.price_mnt * it.qty, ok: !!v.purchasable && it.qty >= 1 && it.qty <= v.max_qty };
  });
  const issues = ls.filter(l => !l.ok).map(l => ({ code: 'unavailable', name: l.name }));
  if (p.delivery.method === 'delivery' && !zone) issues.push({ code: 'zone_required' });
  const subtotal = ls.reduce((a, l) => a + l.line_total_mnt, 0), fee = p.delivery.method === 'delivery' && zone ? zone.fee_mnt : 0;
  return { ok: true, data: { lines: ls, subtotal_mnt: subtotal, delivery_fee_mnt: fee, total_mnt: subtotal + fee, method: p.delivery.method, zone: zone ? zone.name : '', issues } };
}
const REF_CHARS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
function newRef() {
  const d = new Date(), r = crypto.getRandomValues(new Uint8Array(4));
  return 'BSS-' + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0') + '-' + [...r].map(x => REF_CHARS[x % 32]).join('');
}
const sentOrders = () => read('sent', []);
async function netlifyOrder(p) {
  const q = quoteState, c = p.customer;
  const sig = JSON.stringify({ items: p.items, delivery: p.delivery, customer: c, total: q.total_mnt });
  let st; try { st = JSON.parse(sessionStorage.getItem(PREFIX + 'nl') || 'null'); } catch { st = null; }
  if (!st || st.sig !== sig) st = { sig, ref: newRef(), done: false };
  if (st.done) return { ok: true, ref: st.ref };            // already sent: never send the same order twice
  try { sessionStorage.setItem(PREFIX + 'nl', JSON.stringify(st)); } catch { /* still one ref for this attempt */ }
  const order = { ref: st.ref, at: new Date().toISOString(), total: q.total_mnt, subtotal: q.subtotal_mnt, fee: q.delivery_fee_mnt, zone: q.zone, method: q.method,
    items: q.lines.map(l => ({ name: l.name, size_label: l.size_label, flavor: l.flavor, qty: l.qty, unit: l.unit_price_mnt, total: l.line_total_mnt })), phone: c.phone, name: c.name, delivered: null };
  const f = new URLSearchParams({ 'form-name': 'bss-order', 'bot-field': '', order_ref: st.ref, subject: `BSS захиалга ${st.ref} · ${fmt(q.total_mnt)} · ${c.phone}`, total_mnt: String(q.total_mnt),
    items: order.items.map(i => `${dots(i.name, i.size_label, i.flavor)} — ${i.qty} ш × ${i.unit} ₮ = ${i.total} ₮`).join('\n'),
    subtotal_mnt: String(q.subtotal_mnt), delivery: q.method === 'pickup' ? 'Өөрөө авах' : `${q.zone} — ${q.delivery_fee_mnt} ₮`,
    name: c.name, phone: c.phone, email: c.email, city: c.city, district: c.district, khoroo: c.khoroo, address: c.address, note: c.note });
  // The order screen never waits on the form service: the customer always gets the code and bank details.
  st.done = true; try { sessionStorage.setItem(PREFIX + 'nl', JSON.stringify(st)); sessionStorage.setItem(PREFIX + 'body:' + st.ref, f.toString()); } catch { /* ignore */ }
  saveSent(order);
  const ref = st.ref;   // send in the background; the bank screen opens at once
  sendForm(ref).then(() => { if (location.hash === '#done/' + ref) donePage(ref); });
  return { ok: true, ref };
}
const saveSent = o => write('sent', [o, ...sentOrders().filter(x => x.ref !== o.ref)].slice(0, 10));
const sending = new Set();
async function sendForm(ref) {
  const o = sentOrders().find(x => x.ref === ref);
  let body = null; try { body = sessionStorage.getItem(PREFIX + 'body:' + ref); } catch { /* none */ }
  if (!o || o.delivered === true || !body || sending.has(ref)) return o?.delivered === true;
  sending.add(ref);
  let ok = false, why = '';
  if (window.BSS_NETLIFY_DRYRUN === true) ok = true;
  else try {
    const res = await fetch('/', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'text/html' }, body, cache: 'no-store' });
    ok = res.ok; if (!ok) why = 'код ' + res.status;
  } catch { why = navigator.onLine === false ? 'интернэт холболтгүй' : 'сервер хүлээж аваагүй'; }
  sending.delete(ref);
  if (!ok) console.warn('bss-order submit failed:', why);
  saveSent({ ...o, delivered: ok, why: ok ? '' : why });
  if (ok) try { sessionStorage.removeItem(PREFIX + 'body:' + ref); } catch { /* ignore */ }
  return ok;
}
function smsLink(o) {
  const text = [`BSS захиалга ${o.ref}`, ...o.items.map(i => `${i.name} ${i.size_label} × ${i.qty}`), `Нийт: ${fmt(o.total)}`, o.name ? `Нэр: ${o.name}` : '', `Утас: ${o.phone}`].filter(Boolean).join('\n');
  return `sms:${String(phone()).replace(/\D/g, '')}?&body=${encodeURIComponent(text)}`;
}
function donePage(ref) {
  const o = sentOrders().find(x => x.ref === ref);
  if (!o) { main.innerHTML = `<section class="wrap space receipt">${empty(`Захиалгын мэдээллийг ${h(phone())} дугаараас лавлана уу.`, '<a class="under" href="#collection">Дэлгүүрт буцах</a>')}</section>`; return; }
  const bank = S().bank || {};
  main.innerHTML = `<section class="wrap space receipt track"><div class="kicker">${stripes}${o.delivered === false ? 'Захиалгын дугаар' : 'Захиалга илгээгдлээ'}</div><h2>${h(o.ref)}</h2>
  <p class="status pending_payment">Төлбөр хүлээгдэж буй</p>
  ${o.delivered === false ? `<div class="paper confirm-sms"><h3>Захиалгаа бидэнд мессежээр илгээнэ үү</h3>
  <p>Захиалга манайд автоматаар хүрсэнгүй${o.why ? ` (${h(o.why)})` : ''}. Доорх товчийг дарахад захиалгын мэдээлэлтэй мессеж бэлэн болно, илгээх товчийг нь дарна уу.</p>
  <a class="primary wide" href="${h(smsLink(o))}">${h(phone())} руу мессеж илгээх</a>
  <div class="line wrapline">${btn('resend', 'Дахин оролдох', 'under', o.ref)}<a class="under" href="tel:${h(String(phone()).replace(/\D/g, ''))}">Залгах</a></div></div>` : ''}
  <div class="paper bank"><h3>Банкны шилжүүлэг</h3>
  ${bank.account_number ? `${row('Банк', h(bank.bank_name))}${copyRow(/^MN/i.test(bank.account_number) ? 'IBAN дансны дугаар' : 'Дансны дугаар', bank.account_number.replace(/\s/g, ''), bank.account_number)}${row('Хүлээн авагч', h(bank.account_holder))}` : `<p class="notice err">Дансны мэдээллийг ${h(phone())} дугаараас авна уу.</p>`}
  ${copyRow('Төлөх дүн', String(o.total), fmt(o.total))}${copyRow('Гүйлгээний утга', o.ref)}
  <p class="notice">Гүйлгээний утгад захиалгын дугаараа (${h(o.ref)}) бичнэ үү.</p>
  <p class="muted">Төлбөр орж ирснийг манай ажилтан гараар шалгаад таны ${h(o.phone)} дугаар руу залгаж хүргэлтийг тохирно. Асуулт байвал ${h(phone())}.</p>
  ${window.BSS_NETLIFY_DRYRUN === true ? '<p class="muted">Энэ хуудас зөвхөн харагдацыг харуулна, захиалга илгээгдээгүй.</p>' : ''}</div>
  <div class="paper"><h3>Бараа</h3>${o.items.map(i => row(`${h(i.name)}<small>${h(dots(i.size_label, i.flavor, i.qty + ' ш'))}</small>`, fmt(i.total))).join('')}
  ${row('Барааны дүн', fmt(o.subtotal))}${row(o.method === 'pickup' ? 'Өөрөө авах' : 'Хүргэлт' + (o.zone ? ' · ' + h(o.zone) : ''), o.fee ? fmt(o.fee) : 'Үнэгүй')}<div class="line row total"><span>Нийт</span><b>${fmt(o.total)}</b></div></div>
  <div class="line wrapline"><a class="under" href="#collection">Дэлгүүрт буцах</a></div></section>`;
}
function sentPage() {
  const os = sentOrders();
  main.innerHTML = `<section class="wrap space receipt">${heading('Миний захиалга')}<p class="muted">Энэ төхөөрөмжөөс илгээсэн захиалгууд. Төлбөр, хүргэлтийн явцыг ${h(phone())} дугаараас лавлана уу.</p>
  ${os.length ? os.map(o => `<a class="line row orderlink" href="#done/${h(o.ref)}"><span><b>${h(o.ref)}</b><small>${when(o.at)}</small></span><b>${fmt(o.total)} ${icon('arrow')}</b></a>`).join('') : empty('Энэ төхөөрөмж дээр захиалга алга.')}</section>`;
}

// ---------- order tracking ----------
const FLOW = ['new', 'pending_payment', 'payment_review', 'paid', 'preparing', 'shipped', 'completed'];
const FLOW_LABEL = { new: 'Шинэ захиалга', pending_payment: 'Төлбөр хүлээгдэж буй', payment_review: 'Төлбөр шалгаж буй', paid: 'Төлбөр баталгаажсан', preparing: 'Бэлтгэж буй', shipped: 'Хүргэлтэд гарсан', completed: 'Дууссан', cancelled: 'Цуцлагдсан' };
const when = iso => { try { return new Date(iso).toLocaleString('mn-MN', { dateStyle: 'medium', timeStyle: 'short' }); } catch { return iso; } };
const copyRow = (label, value, shown = value) => `<div class="line row"><span>${label}</span><b>${h(shown)} ${ib('copy', 'copy', label + ' хуулах', value)}</b></div>`;
let track = null;
async function trackPage(ref, token) {
  main.innerHTML = `<section class="wrap space receipt"><p>Ачаалж байна…</p></section>`;
  if (!/^BSS-[0-9A-Z]{4}-[0-9A-Z]{4}$/.test(ref || '') || !token) { main.innerHTML = `<section class="wrap space receipt">${empty('Захиалгын холбоос буруу байна.', '<a class="under" href="#orders">Миний захиалга</a>')}</section>`; return; }
  const r = await api('api/orders/' + ref, { headers: { 'X-Order-Token': token } });
  if (!r.ok) {
    main.innerHTML = `<section class="wrap space receipt">${empty(h(r.data.message || 'Захиалга олдсонгүй.') + `<p>Тусламж: ${h(phone())}</p>`, '<a class="under" href="#orders">Миний захиалга</a>')}</section>`; return;
  }
  track = { ref, token, o: r.data };
  if (!myOrders.some(o => o.ref === ref)) { myOrders = [{ ref, token, total: r.data.total_mnt, at: r.data.created_at }, ...myOrders].slice(0, 30); write('orders', myOrders); }
  const o = r.data, cancelled = o.status === 'cancelled';
  const reached = new Set(o.timeline.map(t => t.status));
  const stepper = `<ol class="stepper">${FLOW.map(s => `<li class="${reached.has(s) ? 'done' : ''} ${o.status === s ? 'now' : ''}"><i></i><span>${FLOW_LABEL[s]}</span>${o.timeline.find(t => t.status === s) ? `<small>${when(o.timeline.filter(t => t.status === s).pop().at)}</small>` : ''}</li>`).join('')}${cancelled ? `<li class="done now cancel"><i></i><span>Цуцлагдсан</span>${o.cancel_reason ? `<small>${h(o.cancel_reason)}</small>` : ''}</li>` : ''}</ol>`;
  const pay = o.payment;
  main.innerHTML = `<section class="wrap space receipt track"><div class="kicker">${stripes}Захиалга</div><h2>${h(o.reference)}</h2>
  <p class="status ${h(o.status)}">${h(o.status_label)}</p>
  ${pay ? `<div class="paper bank"><h3>Банкны шилжүүлэг</h3>
    ${pay.account_number ? `${row('Банк', h(pay.bank_name))}${copyRow(/^MN/i.test(pay.account_number) ? 'IBAN дансны дугаар' : 'Дансны дугаар', pay.account_number.replace(/\s/g, ''), pay.account_number)}${row('Хүлээн авагч', h(pay.account_holder))}` : '<p class="notice err">Дансны мэдээлэл түр харагдахгүй байна. ' + h(o.support_phone) + ' дугаарт залгана уу.</p>'}
    ${copyRow('Төлөх дүн', String(pay.amount_mnt), fmt(pay.amount_mnt))}${copyRow('Гүйлгээний утга', pay.payment_reference)}
    ${pay.instructions ? `<p>${h(pay.instructions)}</p>` : ''}
    <p class="muted">Гүйлгээний утгад зөвхөн захиалгын дугаараа бичнэ үү. Ажилтан банкны гүйлгээг гараар шалгаж баталгаажуулна. Баримт илгээх нь төлбөрийг автоматаар баталгаажуулахгүй.</p>
    ${o.reservation_expires_at ? `<p class="notice">Бараа танд ${when(o.reservation_expires_at)} хүртэл хадгалагдана. Энэ хугацаанд төлбөрөө шилжүүлнэ үү.</p>` : ''}</div>` : ''}
  ${o.can_submit_payment ? paymentForm(o) : ''}
  ${o.submissions.length ? `<div class="paper"><h3>Илгээсэн төлбөрийн мэдэгдэл</h3>${o.submissions.map(s => row(when(s.created_at) + (s.receipts ? ' · баримттай' : ''), { submitted: 'Шалгаж буй', confirmed: 'Баталгаажсан', rejected: 'Баталгаажаагүй' }[s.status] || h(s.status))).join('')}</div>` : ''}
  <div class="paper"><h3>Явц</h3>${stepper}</div>
  <div class="paper"><h3>Бараа</h3>${o.items.map(i => row(`${h(i.product_name)}<small>${h(dots(i.size_label, i.flavor, i.quantity + ' ш'))}</small>`, fmt(i.line_total_mnt))).join('')}
  ${row('Барааны дүн', fmt(o.subtotal_mnt))}${row(o.delivery.method === 'pickup' ? 'Өөрөө авах' : 'Хүргэлт', o.delivery_fee_mnt ? fmt(o.delivery_fee_mnt) : 'Үнэгүй')}<div class="line row total"><span>Нийт</span><b>${fmt(o.total_mnt)}</b></div></div>
  <div class="paper"><h3>Хүлээн авагч</h3>${row('Нэр', h(o.customer.name))}${row('Утас', h(o.customer.phone))}
  ${o.delivery.method === 'pickup' ? row('Хэлбэр', 'Дэлгүүрээс өөрөө авах') : row('Хаяг', h([o.delivery.zone, o.delivery.city, o.delivery.district, o.delivery.khoroo, o.delivery.address].filter(Boolean).join(', ')))}</div>
  <p class="muted">Энэ хуудасны холбоос нь таны захиалгын нууц түлхүүр. Бусадтай бүү хуваалцаарай. Асуулт байвал ${h(o.support_phone)}.</p>
  <div class="line wrapline">${btn('refresh', 'Шинэчлэх', 'outline dark')}${btn('forget', 'Энэ төхөөрөмжөөс устгах', 'under', ref)}<a class="under" href="#collection">Дэлгүүрт буцах</a></div></section>`;
  bindPayment();
}
function paymentForm(o) {
  return `<form class="paper payform" id="payform" novalidate><h3>Төлбөр шилжүүлснээ мэдэгдэх</h3>
  <p class="muted">${o.receipt_store === 'd1' ? 'Шилжүүлсний дараа баримтын зураг эсвэл дэлгэцийн зургаа (JPG, PNG, WebP) хавсаргана уу. Том зургийг утас өөрөө жижигрүүлж илгээнэ.' : `Шилжүүлсний дараа баримтын зураг (JPG, PNG, WebP) эсвэл PDF хавсаргана уу. Хамгийн ихдээ ${o.receipt_max_mb} МБ.`}</p>
  <div class="two">${input('payer_name', 'Шилжүүлсэн хүний нэр', 'maxlength="80" autocomplete="name"')}${input('payer_bank', 'Шилжүүлсэн банк', 'maxlength="80"')}</div>
  <div class="two">${input('amount', 'Шилжүүлсэн дүн (₮)', `inputmode="numeric" maxlength="10" value="${o.total_mnt}"`)}${input('transfer_note', 'Гүйлгээний утга', `maxlength="300" value="${h(o.reference)}"`)}</div>
  <label class="file" for="f-receipt">${icon('upload')}<span id="fname">Баримт сонгох</span><input id="f-receipt" name="receipt" type="file" accept="${o.receipt_store === 'd1' ? 'image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp' : 'image/jpeg,image/png,image/webp,application/pdf,.jpg,.jpeg,.png,.webp,.pdf'}" aria-describedby="e-receipt"></label><span class="ferr" id="e-receipt"></span>
  <div class="progressbar" hidden><i></i><span></span></div>
  <button class="primary" type="submit" id="paybtn">Мэдэгдэл илгээх</button></form>`;
}
let payKey = null;
function bindPayment() {
  const f = $('#payform'); if (!f) return;
  const maxMb = track.o.receipt_max_mb;
  f.elements.receipt.addEventListener('change', () => {
    const file = f.elements.receipt.files[0];
    $('#fname').textContent = file ? `${file.name.slice(0, 40)} · ${(file.size / 1048576).toFixed(2)} МБ` : 'Баримт сонгох';
    $('#e-receipt').textContent = '';
    const d1 = track.o.receipt_store === 'd1', isImg = file && (/^image\/(jpeg|png|webp)$/.test(file.type) || /\.(jpe?g|png|webp)$/i.test(file.name));
    if (file && d1 && !isImg) $('#e-receipt').textContent = 'Баримтын зургаа (JPG, PNG, WebP) сонгоно уу.';
    else if (file && !d1 && file.size > maxMb * 1048576) $('#e-receipt').textContent = `Файл ${maxMb} МБ-аас том байна.`;
    else if (file && !isImg && !/^application\/pdf$/.test(file.type) && !/\.pdf$/i.test(file.name)) $('#e-receipt').textContent = 'Зөвхөн JPG, PNG, WebP эсвэл PDF файл.';
    payKey = null;
  });
  f.addEventListener('input', () => { payKey = null; });
  f.addEventListener('submit', e => { e.preventDefault(); sendPayment(f); });
}
// Shrink a receipt photo on the phone so it fits the store's limit (used when receipts are kept in the database).
async function shrinkImage(file, maxBytes) {
  if (file.size <= maxBytes) return file;
  try {
    const bmp = await createImageBitmap(file);
    let side = 1800, q = 0.85, blob = null;
    for (let i = 0; i < 8; i++) {
      const k = Math.min(1, side / Math.max(bmp.width, bmp.height));
      const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
      blob = await new Promise(r => c.toBlob(r, 'image/jpeg', q));
      if (blob && blob.size <= maxBytes) return new File([blob], 'receipt.jpg', { type: 'image/jpeg' });
      if (q > 0.6) q -= 0.1; else side = Math.round(side * 0.8);
    }
  } catch { /* fall through */ }
  return file;
}
async function sendPayment(f) {
  let file = f.elements.receipt.files[0];
  const maxMb = track.o.receipt_max_mb;
  if ($('#e-receipt').textContent) return;
  if (!file && !f.elements.payer_name.value.trim()) { $('#e-receipt').textContent = 'Баримт хавсаргах эсвэл шилжүүлсэн хүний нэрийг бичнэ үү.'; return; }
  if (file && track.o.receipt_store === 'd1') file = await shrinkImage(file, Math.floor(maxMb * 1048576 * 0.95));
  if (file && file.size > maxMb * 1048576) { $('#e-receipt').textContent = `Зураг хэт том байна. Дэлгэцийн зураг (screenshot) авч дахин оролдоно уу.`; return; }
  if (!payKey) { const b = crypto.getRandomValues(new Uint8Array(18)); payKey = Array.from(b, x => x.toString(16).padStart(2, '0')).join(''); }
  const fd = new FormData();
  fd.set('idempotency_key', payKey);
  for (const k of ['payer_name', 'payer_bank', 'transfer_note']) fd.set(k, f.elements[k].value.trim());
  const amt = f.elements.amount.value.replace(/[^\d]/g, ''); if (amt) fd.set('amount', amt);
  if (file) fd.set('receipt', file, 'receipt');
  const bar = $('.progressbar', f), btnEl = $('#paybtn');
  bar.hidden = false; btnEl.disabled = true; btnEl.textContent = 'Илгээж байна…';
  const xhr = new XMLHttpRequest();
  xhr.open('POST', 'api/orders/' + track.ref + '/payments');
  xhr.setRequestHeader('X-Order-Token', track.token);
  xhr.upload.onprogress = e => { if (e.lengthComputable) { const pc = Math.round(e.loaded / e.total * 100); $('i', bar).style.width = pc + '%'; $('span', bar).textContent = pc + '%'; } };
  const fail = msg => { btnEl.disabled = false; btnEl.textContent = 'Дахин илгээх'; $('#e-receipt').textContent = msg; };
  xhr.onerror = () => fail('Сүлжээний алдаа. «Дахин илгээх» дарна уу. Давхар бүртгэгдэхгүй.');
  xhr.onload = () => {
    let d = {}; try { d = JSON.parse(xhr.responseText); } catch { /* empty */ }
    if (xhr.status >= 200 && xhr.status < 300) { toast('Төлбөрийн мэдэгдэл илгээгдлээ. Ажилтан шалгаж баталгаажуулна.'); payKey = null; trackPage(track.ref, track.token); }
    else fail(d.message || (xhr.status === 413 ? 'Файл хэт том байна.' : xhr.status === 415 ? 'Файлын төрөл буруу байна.' : 'Илгээж чадсангүй. Дахин оролдоно уу.'));
  };
  xhr.send(fd);
}
function ordersPage() {
  main.innerHTML = `<section class="wrap space receipt">${heading('Миний захиалга')}<p class="muted">Энэ төхөөрөмжөөс хийсэн захиалгын холбоосууд. Өөр төхөөрөмжөөс хийсэн бол захиалгын холбоосоо доор буулгана уу.</p>
  ${myOrders.length ? myOrders.map(o => `<a class="line row orderlink" href="#track/${h(o.ref)}/${h(o.token)}"><span><b>${h(o.ref)}</b><small>${when(o.at)}</small></span><b>${fmt(o.total)} ${icon('arrow')}</b></a>`).join('') : empty('Энэ төхөөрөмж дээр захиалга алга.')}
  <form id="openlink" class="paper"><label for="f-link">Захиалгын холбоос<input id="f-link" name="link" placeholder="https://…/#track/BSS-…" autocomplete="off"></label><button class="primary" type="submit">Нээх</button></form>
  <p class="muted">Холбоосоо алдсан бол ${h(phone())} дугаарт захиалгын дугаар, утсаа хэлж лавлана уу.</p></section>`;
  $('#openlink').addEventListener('submit', e => {
    e.preventDefault();
    const m = String(e.target.elements.link.value).match(/#track\/(BSS-[0-9A-Z]{4}-[0-9A-Z]{4})\/([A-Za-z0-9_-]{20,})/);
    if (m) location.hash = `track/${m[1]}/${m[2]}`; else toast('Холбоос буруу байна.');
  });
}

// ---------- motion ----------
let observer, watch, frame, paused = false;
function film(stop) {
  const v = $('.hero video'), b = $('[data-act=film]');
  if (!v || !b) return;
  paused = stop;
  $('.hero').classList.toggle('paused', stop);
  b.innerHTML = icon(stop ? 'play' : 'pause');
  b.title = stop ? 'Хөдөлгөөн тоглуулах' : 'Хөдөлгөөн түр зогсоох'; b.setAttribute('aria-label', b.title);
  if (stop) { v.pause(); return; }
  if (!v.src) { v.src = innerWidth <= 760 ? 'assets/training-m.mp4' : 'assets/training.mp4'; v.muted = true; }
  v.play().catch(() => v.classList.remove('playing'));
}
let scenes = [], rot = 0, rotTimer = 0;
function showGroup(n) {
  const gs = $$('.lineup .lgroup');
  if (!gs.length) return;
  gs[0].classList.remove('first');
  gs.forEach((g, i) => { const on = i === n; g.classList.toggle('on', on); if (on) g.removeAttribute('aria-hidden'); else g.setAttribute('aria-hidden', 'true');
    $$('a', g).forEach(a => on ? a.removeAttribute('tabindex') : a.setAttribute('tabindex', '-1')); });
  $$('.ldots i').forEach((d, i) => d.classList.toggle('on', i === n));
}
// The intro lineup shows three products at a time and moves on to the next three every few seconds (not when motion is paused or reduced).
function rotateLineup() {
  const gs = $$('.lineup .lgroup'), hero = $('.hero');
  if (gs.length < 2 || !hero || paused || motion.matches || document.hidden || hero.getBoundingClientRect().bottom < 0) return;
  rot = (rot + 1) % gs.length; showGroup(rot);
}
function startMotion() {
  const v = $('.hero video');
  if (v) {
    v.onplaying = () => v.classList.add('playing');
    v.onerror = () => { v.classList.remove('playing'); $('.player')?.setAttribute('hidden', ''); };
    v.ontimeupdate = () => { if (v.duration) $('.player i')?.style.setProperty('width', (v.currentTime / v.duration * 100) + '%'); };
    film(paused || motion.matches);
  }
  clearInterval(rotTimer); rot = 0;
  if ($$('.lineup .lgroup').length > 1) rotTimer = setInterval(rotateLineup, 4500);
  scenes = $$('[data-pin],[data-scene]');
  if ('IntersectionObserver' in window) {
    observer = new IntersectionObserver(entries => { for (const en of entries) if (en.isIntersecting) { en.target.classList.add('visible'); observer.unobserve(en.target); } }, { threshold: .18 });
    $$('.featured,.learn,.compare,.deliver,[data-scene]').forEach(el => { el.classList.add('reveal'); observer.observe(el); });
    if (v) { watch = new IntersectionObserver(([en]) => { if (!en.isIntersecting) v.pause(); else if (!paused) v.play().catch(() => {}); }); watch.observe(v); }
  } else $$('[data-scene]').forEach(el => el.classList.add('visible'));
  scrollFx();
}
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
function scrollFx() {
  if (frame) return;
  frame = requestAnimationFrame(() => {
    frame = 0;
    const hero = $('.hero'), vh = innerHeight, navH = $('header')?.offsetHeight || 64;
    if (hero && !motion.matches && scrollY < hero.offsetHeight) hero.style.setProperty('--y', Math.min(scrollY * .115, 90) + 'px');
    for (const el of scenes) {
      const r = el.getBoundingClientRect();
      if (r.bottom < -50 || r.top > vh + 50) continue;
      if (el.hasAttribute('data-pin')) {
        const pin = el.firstElementChild;
        const t = motion.matches ? 1 : clamp((navH - r.top) / Math.max(1, r.height - pin.offsetHeight));
        el.style.setProperty('--t', t.toFixed(4));
        const step = t >= .82 ? 6 : t >= .64 ? 5 : t >= .46 ? 4 : t >= .28 ? 3 : t >= .1 ? 2 : r.top < vh * .6 ? 1 : 0;
        const st = motion.matches ? 6 : step;
        if (el.dataset.step !== String(st)) { el.dataset.step = st; el.style.setProperty('--s', st); }
      } else {
        const p = motion.matches ? .5 : clamp((vh - r.top) / (vh + r.height));
        el.style.setProperty('--p', p.toFixed(4));
      }
    }
    if ($('.hero')) {
      let key = [...links.map(l => l[0])].reverse().find(id => $('#' + id)?.getBoundingClientRect().top < 140) || 'home';
      if (scrollY + innerHeight >= document.documentElement.scrollHeight - 3) key = 'contact';
      if (['gold', 'tech', 'crea'].some(id => { const r = $('#' + id)?.getBoundingClientRect(); return r && r.top < 140 && r.bottom > 140; })) key = 'collection';
      $$('header nav a').forEach(a => a.classList.toggle('current', a.hash === '#' + key));
    }
  });
}
addEventListener('scroll', scrollFx, { passive: true });
addEventListener('resize', scrollFx);

// ---------- router ----------
let here = '', homeY = 0, wasHome = false;
history.scrollRestoration = 'manual';
async function render(force = false) {
  if (dialog.open) dialog.close();
  const hash = decodeURIComponent(location.hash.slice(1)) || 'home';
  const [k, a, b] = hash.split('/');
  if (k === 'admin') { document.body.classList.add('admin'); return loadAdmin(a, b); }
  document.body.classList.remove('admin');
  if (!DATA && !loadError) await loadCatalog();
  const landing = LANDING.includes(k);
  const sameHome = landing && wasHome && !force && $('.hero');
  if (!landing && wasHome) homeY = scrollY;
  observer?.disconnect(); watch?.disconnect();
  if (!sameHome) {
    chrome();
    document.title = 'BSS — Best Selling Store · Built for the next level';
    document.body.classList.toggle('productView', k === 'p');
    if (loadError) main.innerHTML = `<section class="wrap space">${empty('Дэлгүүрийн мэдээлэл ачаалж чадсангүй. Интернэт холболтоо шалгаад дахин оролдоно уу.', btn('reload', 'Дахин ачаалах', 'primary'))}<p class="center">Утас: ${h(phone())}</p></section>`;
    else if (landing) home();
    else if (k === 'p' && bySlug(a)) detail(bySlug(a));
    else if (k === 'checkout') checkout();
    else if (k === 'done' && NETLIFY) donePage(a);
    else if ((k === 'track' || k === 'orders') && NETLIFY) sentPage();
    else if (k === 'track') await trackPage(a, b);
    else if (k === 'orders') ordersPage();
    else main.innerHTML = `<section class="wrap space">${empty('Хуудас олдсонгүй.', '<a class="under" href="#collection">Бүтээгдэхүүн үзэх</a>')}</section>`;
    update();
  } else if (landing) startMotion();
  const restoring = landing && here === 'p' && k === 'home';
  wasHome = landing; here = k;
  if (restoring && homeY) window.scrollTo(0, homeY);
  else if (landing && k !== 'home' && $('#' + k)) $('#' + k).scrollIntoView({ behavior: sameHome && !motion.matches ? 'smooth' : 'instant' });
  else window.scrollTo({ top: 0, behavior: 'instant' });
  if (!landing) main.focus({ preventScroll: true });
  scrollFx();
}
let adminLoading = null;
function loadAdmin(a, b) {
  $('header').innerHTML = ''; $('footer').innerHTML = '';
  if (window.BSSAdmin) return window.BSSAdmin.render(a, b);
  if (!adminLoading) adminLoading = new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'admin.js'; s.onload = res; s.onerror = rej; document.head.appendChild(s); });
  main.innerHTML = '<section class="wrap space"><p>Ачаалж байна…</p></section>';
  return adminLoading.then(() => window.BSSAdmin.render(a, b)).catch(() => { main.innerHTML = empty('Админ хэсгийг ачаалж чадсангүй.'); });
}
addEventListener('hashchange', () => render());
document.addEventListener('click', async e => {
  const a = e.target.closest('a');
  if (a?.getAttribute('href')?.startsWith('#')) {
    if (dialog.open) dialog.close();
    if (a.hash === location.hash) { e.preventDefault(); render(); }
    return;
  }
  const el = e.target.closest('[data-act]'); if (!el || document.body.classList.contains('admin')) return;
  const { act, id } = el.dataset;
  switch (act) {
    case 'menu': openPanel('Цэс', '<nav>' + nav() + '<a href="#orders">Миний захиалга</a></nav>'); break;
    case 'back': if (history.length > 1) history.back(); else location.hash = 'collection'; break;
    case 'photo': pi = +id; { const img = $('#product'); img.removeAttribute('srcset'); img.src = photos[pi].src; img.alt = photos[pi].alt || ''; } $$('.thumbs button').forEach((x, i) => x.classList.toggle('chosen', i === pi)); break;
    case 'zoom': openPanel('Томруулж харах', `<button data-act="magnify" class="magnify"><img src="${h(photos[pi].src)}" alt="${h(photos[pi].alt || '')}"></button>`, 'zoom'); break;
    case 'magnify': el.classList.toggle('enlarge'); break;
    case 'close': dialog.close(); break;
    case 'favorites': favorites(); break;
    case 'fav': { const i = fav.indexOf(id); if (i < 0) fav.push(id); else fav.splice(i, 1); write('fav', fav); update(); if (dialog.open && dialog.matches('.favorites')) favorites(); else toast(i < 0 ? 'Хадгаллаа' : 'Хаслаа'); break; }
    case 'film': film(!paused); break;
    case 'cat': filterCat(id); break;
    case 'add': case 'buy': {
      const n = el.closest('.purchase') ? q : 1;
      if (setQty(id, (cart[id] || 0) + n)) {
        if (act === 'buy') location.hash = 'checkout';
        else { el.classList.add('added'); setTimeout(() => el.classList.remove('added'), 500); toast('Сагсанд нэмлээ · ' + totalQty() + ' ширхэг'); }
      }
      break;
    }
    case 'cart': cartPanel(); break;
    case 'policy': policyPanel(id); break;
    case 'plus': case 'minus': case 'remove': {
      const d = act === 'plus' ? 1 : -1;
      if (!id) { const v = V(bySlug(location.hash.split('/')[1] ? decodeURIComponent(location.hash.split('/')[1]) : '')); q = Math.max(1, Math.min(v.max_qty || 1, q + d)); $('#quantity').innerHTML = qtyCtl(q, ''); return; }
      const top = dialog.scrollTop;
      if (setQty(id, act === 'remove' ? 0 : (cart[id] || 0) + d)) {
        if (dialog.open) { cartPanel(); dialog.scrollTop = top; }
        if (here === 'checkout') { if (!lines().length) checkout(); else refreshQuote(); }
      }
      break;
    }
    case 'resend': { el.disabled = true; const okR = await sendForm(id); toast(okR ? 'Захиалга илгээгдлээ' : 'Илгээгдсэнгүй. Мессежээр илгээнэ үү.'); donePage(id); break; }
    case 'copy': try { await navigator.clipboard.writeText(id); toast('Хууллаа'); } catch { openPanel('Сонгоод хуулна уу', `<input readonly value="${h(id)}">`); $('input', dialog).select(); } break;
    case 'refresh': if (track) trackPage(track.ref, track.token); break;
    case 'forget': myOrders = myOrders.filter(o => o.ref !== id); write('orders', myOrders); location.hash = 'orders'; break;
    case 'reload': DATA = null; loadError = false; render(true); break;
  }
});
document.addEventListener('error', e => {
  const t = e.target;
  if (t instanceof HTMLImageElement && !t.dataset.failed) { t.dataset.failed = 1; t.removeAttribute('srcset'); t.closest('picture')?.querySelector('source')?.remove(); t.src = 'assets/favicon.png'; }
}, true);
addEventListener('storage', e => {
  if (e.key === PREFIX + 'cart') { cart = read('cart', {}); update(); }
  if (e.key === PREFIX + 'orders') myOrders = read('orders', []);
});
$('#opening')?.addEventListener('animationend', e => { if (e.animationName === 'out') document.documentElement.classList.remove('intro'); });
// Re-check catalog (stock/prices/ordering state) when the tab comes back into view.
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState === 'visible' && DATA && !document.body.classList.contains('admin')) { const before = JSON.stringify(DATA); await loadCatalog(true); if (JSON.stringify(DATA) !== before && ['checkout', 'p'].includes(here) === false) update(); }
});
if (document.readyState === 'loading') addEventListener('DOMContentLoaded', () => render()); else render();
