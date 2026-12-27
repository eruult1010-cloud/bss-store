'use strict';
// BSS admin console (Stage F). Loaded only at #admin. Every action is authorised on the server;
// this file only renders what the API returns. The session lives in an HttpOnly cookie; the CSRF token is kept in memory.
(() => {
  const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const h = v => String(v ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
  const fmt = v => Number(v || 0).toLocaleString('en-US') + ' ₮';
  const when = iso => { if (!iso) return '—'; try { return new Date(iso).toLocaleString('mn-MN', { dateStyle: 'short', timeStyle: 'short' }); } catch { return iso; } };
  const main = $('main');
  let csrf = '', me = null, poll = 0, lastUnread = null;
  const can = p => !!me?.permissions.includes(p);
  const STATUS = { new: 'Шинэ захиалга', pending_payment: 'Төлбөр хүлээгдэж буй', payment_review: 'Төлбөр шалгаж буй', paid: 'Төлбөр баталгаажсан', preparing: 'Бэлтгэж буй', shipped: 'Хүргэлтэд гарсан', completed: 'Дууссан', cancelled: 'Цуцлагдсан' };
  const MODE = { stock: 'Үлдэгдлээр', preorder: 'Захиалгаар', unavailable: 'Борлуулахгүй' };
  const SUB = { submitted: 'Шалгах', confirmed: 'Баталгаажсан', rejected: 'Татгалзсан' };

  async function api(path, { method = 'GET', body, form } = {}) {
    const headers = {};
    if (method !== 'GET') headers['X-CSRF-Token'] = csrf;
    let payload;
    if (form) payload = form; else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
    let r;
    try { r = await fetch('api/admin/' + path, { method, headers, body: payload, credentials: 'same-origin', cache: 'no-store' }); }
    catch { return { ok: false, status: 0, data: { message: 'Сүлжээний алдаа.' } }; }
    let data = {}; try { data = await r.json(); } catch { /* none */ }
    if (r.status === 401 && path !== 'login' && path !== 'setup') { me = null; csrf = ''; stopPoll(); showLogin('Нэвтрэх хугацаа дууссан. Дахин нэвтэрнэ үү.'); }
    return { ok: r.ok, status: r.status, data };
  }
  const errText = d => (d?.message || d?.error || 'Алдаа гарлаа.') + (d?.field ? ` (${d.field})` : '') + (Array.isArray(d?.items) ? ': ' + d.items.join(', ') : '');
  function note(t, bad = false) { const n = $('#note'); n.textContent = t; n.style.background = bad ? '#8a1c1c' : ''; n.classList.add('show'); clearTimeout(note.t); note.t = setTimeout(() => n.classList.remove('show'), 3200); }
  const formData = f => Object.fromEntries(new FormData(f));
  async function submitForm(f, fn) {
    const b = $('button[type=submit]', f); if (b) b.disabled = true;
    const out = $('.formerr', f); if (out) out.textContent = '';
    try { const r = await fn(formData(f)); if (r && !r.ok) { if (out) out.textContent = errText(r.data); else note(errText(r.data), true); } return r; }
    finally { if (b) b.disabled = false; }
  }
  const field = (name, label, value = '', attrs = '', type = 'text') => `<label>${label}<input name="${name}" type="${type}" value="${h(value)}" ${attrs}></label>`;
  const area = (name, label, value = '', attrs = '') => `<label class="span">${label}<textarea name="${name}" ${attrs}>${h(value)}</textarea></label>`;
  const check = (name, label, on) => `<label class="check span"><input type="checkbox" name="${name}" ${on ? 'checked' : ''}> ${label}</label>`;
  const tabs = cur => `<nav class="tabs" aria-label="Админ цэс">${[['', 'Самбар'], ['orders', 'Захиалга'], ['inventory', 'Үлдэгдэл'], ['products', 'Бараа'], ['settings', 'Тохиргоо', 'settings.view'], ['staff', 'Ажилтан', 'staff.manage'], ['audit', 'Үйлдлийн бүртгэл', 'audit.view'], ['account', 'Миний бүртгэл']]
    .filter(t => !t[2] || can(t[2])).map(([k, t]) => `<a href="#admin${k ? '/' + k : ''}" class="${cur === k ? 'chosen' : ''}">${t}${k === 'orders' ? '<b id="unreadBadge" class="badge"></b>' : ''}</a>`).join('')}</nav>`;
  function frame(cur, body) {
    main.innerHTML = `<section class="wrap space adminx"><div class="line"><a href="#home" class="logo dark-logo">BSS · Админ</a><div class="line"><small>${h(me.user.display_name)} · ${me.user.role === 'owner' ? 'Эзэн' : 'Борлуулалт'}</small><button class="under" data-a="logout">Гарах</button></div></div>${tabs(cur)}<div id="view">${body}</div></section>`;
    refreshBadge();
  }
  const stopPoll = () => { clearInterval(poll); poll = 0; };
  async function refreshBadge() {
    if (!me) return;
    const r = await fetch('api/admin/summary', { credentials: 'same-origin', cache: 'no-store' }).catch(() => null);
    if (!r || !r.ok) return;
    const d = await r.json();
    const n = d.metrics.unread + d.metrics.submissions_waiting;
    const b = $('#unreadBadge'); if (b) b.textContent = n ? String(n) : '';
    if (lastUnread !== null && d.metrics.unread > lastUnread) note('Шинэ захиалга ирлээ.');
    lastUnread = d.metrics.unread;
    document.title = (n ? `(${n}) ` : '') + 'BSS Админ';
  }

  // ---------- auth ----------
  async function showLogin(msg = '') {
    stopPoll();
    const st = await fetch('api/admin/setup', { cache: 'no-store' }).then(r => r.json()).catch(() => ({ owner_exists: true }));
    if (!st.owner_exists) return showSetup(st);
    main.innerHTML = `<section class="wrap space receipt"><div class="kicker">BSS</div><h2>Ажилтны нэвтрэлт</h2>${msg ? `<p class="notice">${h(msg)}</p>` : ''}
    <form id="login" class="paper stack" autocomplete="on">${field('username', 'Нэвтрэх нэр', '', 'required autocomplete="username" autocapitalize="none"')}${field('password', 'Нууц үг', '', 'required autocomplete="current-password"', 'password')}
    <p class="formerr ferr" role="alert"></p><button class="primary" type="submit">Нэвтрэх</button></form><a class="under" href="#home">Дэлгүүр рүү буцах</a></section>`;
    $('#login').addEventListener('submit', e => { e.preventDefault(); submitForm(e.target, async d => {
      const r = await api('login', { method: 'POST', body: d });
      if (r.ok) { csrf = r.data.csrf; await loadMe(); route(); }
      return r;
    }); });
  }
  function showSetup(st) {
    main.innerHTML = `<section class="wrap space receipt"><div class="kicker">BSS</div><h2>Эзний бүртгэл үүсгэх</h2>
    <p>Энэ хуудас эзний эрх нэг ч байхгүй үед л ажиллана. Cloudflare дээр тохируулсан <b>SETUP_TOKEN</b> нууц түлхүүрийг оруулна. Нэг удаа амжилттай болсны дараа хаагдана.</p>
    ${st.setup_token_configured ? '' : '<p class="notice err">SETUP_TOKEN тохируулаагүй байна (32+ тэмдэгт). Заавар: docs/DEPLOY.md</p>'}
    <form id="setup" class="paper stack">${field('setup_token', 'SETUP_TOKEN', '', 'required autocomplete="off"', 'password')}${field('username', 'Нэвтрэх нэр (латин, 3-40)', '', 'required pattern="[A-Za-z0-9._-]{3,40}" autocomplete="username" autocapitalize="none"')}
    ${field('display_name', 'Харагдах нэр', '', 'maxlength="80"')}${field('password', 'Нууц үг (12+ тэмдэгт)', '', 'required minlength="12" autocomplete="new-password"', 'password')}
    <p class="formerr ferr" role="alert"></p><button class="primary" type="submit">Эзний бүртгэл үүсгэх</button></form></section>`;
    $('#setup').addEventListener('submit', e => { e.preventDefault(); submitForm(e.target, async d => {
      const r = await api('setup', { method: 'POST', body: d });
      if (r.ok) { note('Бүртгэл үүслээ. Одоо нэвтэрнэ үү.'); showLogin(); }
      return r;
    }); });
  }
  async function loadMe() {
    const r = await fetch('api/admin/me', { credentials: 'same-origin', cache: 'no-store' }).catch(() => null);
    if (!r || !r.ok) { me = null; return false; }
    me = await r.json(); csrf = me.csrf; return true;
  }

  // ---------- dashboard ----------
  const metric = (label, value, href = '') => `<div>${href ? `<a href="${href}">` : ''}<small>${label}</small><h3>${value}</h3>${href ? '</a>' : ''}</div>`;
  async function dashboard() {
    const r = await api('summary'); if (!r.ok) return;
    const d = r.data, m = d.metrics, c = d.checklist;
    frame('', `${d.ordering_live ? '<p class="notice ok">Онлайн захиалга идэвхтэй.</p>' : '<p class="notice warn">Онлайн захиалга идэвхгүй. Доорх жагсаалтыг гүйцээгээд эзэн идэвхжүүлнэ.</p>'}
    <div class="metrics">${metric('Нийт захиалга', m.total_orders, '#admin/orders')}${metric('Шинэ / уншаагүй', m.unread, '#admin/orders/unread')}${metric('Төлбөр хүлээгдэж буй', m.pending_payment + m.new, '#admin/orders/pending_payment')}
    ${metric('Төлбөр шалгах', m.payment_review + (m.submissions_waiting ? ` <small>(${m.submissions_waiting} мэдэгдэл)</small>` : ''), '#admin/orders/payment_review')}${metric('Төлбөр баталгаажсан', m.paid, '#admin/orders/paid')}${metric('Бэлтгэж буй', m.preparing, '#admin/orders/preparing')}
    ${metric('Хүргэлтэд', m.shipped, '#admin/orders/shipped')}${metric('Дууссан', m.completed, '#admin/orders/completed')}${metric('Цуцлагдсан', m.cancelled, '#admin/orders/cancelled')}
    ${metric('Баталгаажсан орлого', fmt(m.verified_revenue_mnt))}${metric('Барааны тоо', m.product_count, '#admin/products')}${metric('Бага үлдэгдэл', d.low_stock.length, '#admin/inventory')}</div>
    <div class="split"><div><h3>Сүүлийн захиалга</h3>${d.recent.length ? d.recent.map(orderRow).join('') : '<p class="muted">Захиалга алга. Шинэ мэдээллийн сан хоосон эхэлнэ.</p>'}
    <h3 class="gap">Үлдэгдэл</h3>${invTable(d.inventory, false)}</div>
    <div>${checklist(c)}</div></div>`);
    bindChecklist(() => dashboard());
  }
  function checklist(c) {
    return `<div class="paper"><h3>Онлайн захиалга нээхийн өмнө</h3>${c.items.map(i => `<div class="line row"><span>${i.ok ? '✓' : '○'} ${h(i.label)}${i.detail ? `<small>${h(i.detail)}</small>` : ''}</span><b class="${i.ok ? 'okc' : 'badc'}">${i.ok ? 'Бэлэн' : 'Дутуу'}</b></div>`).join('')}
    <h3 class="gap">Нэмэлт</h3>${c.advisory.map(i => `<div class="line row"><span>${h(i.label)}${i.detail ? `<small>${h(i.detail)}</small>` : ''}</span><b class="${i.ok ? 'okc' : 'muted'}">${i.ok ? 'Тийм' : 'Үгүй'}</b></div>`).join('')}
    ${can('ordering.activate') ? (c.live ? `<form id="deactivate" class="stack gap"><p>Онлайн захиалга идэвхтэй байна.</p><button class="outline darkline" type="submit">Онлайн захиалгыг түр зогсоох</button></form>`
      : `<form id="activate" class="stack gap"><p class="muted">Бүх зүйл «Бэлэн» болсны дараа нууц үгээ оруулж, ИДЭВХЖҮҮЛЭХ гэж бичээд идэвхжүүлнэ. Банкны мэдээлэл өөрчлөгдвөл автоматаар зогсоно.</p>
      ${field('password', 'Нууц үг', '', 'required autocomplete="current-password"', 'password')}${field('confirm', 'ИДЭВХЖҮҮЛЭХ гэж бичнэ үү', '', 'required autocomplete="off"')}<p class="formerr ferr"></p>
      <button class="primary" type="submit" ${c.ready ? '' : 'disabled'}>Онлайн захиалга нээх</button></form>`) : ''}</div>`;
  }
  function bindChecklist(after) {
    $('#activate')?.addEventListener('submit', e => { e.preventDefault(); submitForm(e.target, async d => {
      const r = await api('ordering', { method: 'POST', body: { live: true, password: d.password, confirm: d.confirm.trim() } });
      if (r.ok) { note('Онлайн захиалга нээгдлээ.'); after(); } return r;
    }); });
    $('#deactivate')?.addEventListener('submit', async e => { e.preventDefault(); if (!confirm('Онлайн захиалгыг зогсоох уу?')) return;
      const r = await api('ordering', { method: 'POST', body: { live: false } }); if (r.ok) { note('Зогсоолоо.'); after(); } else note(errText(r.data), true); });
  }
  const orderRow = o => `<a class="adminrow orow ${o.admin_seen_at ? '' : 'unread'}" href="#admin/order/${o.id}"><span><b>${h(o.reference)}</b> ${o.admin_seen_at ? '' : '<i class="dot" title="Уншаагүй"></i>'}<small>${h(o.customer_name)}${o.phone ? ' · ' + h(o.phone) : ''} · ${when(o.created_at)}</small></span>
    <span class="st ${h(o.status)}">${h(o.status_label)}${o.waiting ? ` · ${o.waiting} мэдэгдэл` : ''}</span><b>${fmt(o.total_mnt)}</b></a>`;
  function invTable(inv, actions) {
    return `<div class="table"><table><thead><tr><th>Бараа</th><th>Байгаа</th><th>Нөөцлөгдсөн</th><th>Боломжит</th><th>Төлөв</th>${actions ? '<th></th>' : ''}</tr></thead><tbody>${inv.map(i => `<tr class="${i.low ? 'lowrow' : ''}">
      <td><b>${h(i.name)}</b><small>${h(i.sku)} · ${h(i.size_label)}</small></td><td>${i.on_hand}</td><td>${i.reserved}</td><td>${i.available}${i.low ? ' <span class="badc">бага</span>' : ''}</td>
      <td>${i.confirmed ? 'Баталгаажсан' : i.shown_in_stock ? '<span class="badc">Бэлэн · тоо оруулаагүй</span>' : '<span class="badc">Баталгаажаагүй</span>'}<small>${MODE[i.mode] || h(i.mode)} · босго ${i.low_stock_threshold}</small></td>${actions ? `<td>${actions(i)}</td>` : ''}</tr>`).join('')}</tbody></table></div>`;
  }

  // ---------- orders ----------
  async function orders(status = '', q = '', page = 1) {
    const qs = new URLSearchParams({ status, q, page }).toString();
    const r = await api('orders?' + qs); if (!r.ok) return;
    const d = r.data, pages = Math.max(1, Math.ceil(d.total / d.page_size));
    frame('orders', `<form id="ofilter" class="line wrapline"><input name="q" value="${h(q)}" placeholder="Дугаар, утас, нэрээр хайх" aria-label="Хайх" id="orderSearch">
      <select name="status" aria-label="Төлөв"><option value="">Бүх төлөв</option><option value="action" ${status === 'action' ? 'selected' : ''}>Анхаарах шаардлагатай</option><option value="unread" ${status === 'unread' ? 'selected' : ''}>Уншаагүй</option>${Object.entries(STATUS).map(([k, v]) => `<option value="${k}" ${status === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
      <button class="primary" type="submit">Шүүх</button>${can('orders.export') ? `<a class="under" href="api/admin/orders.csv${status && STATUS[status] ? '?status=' + status : ''}" download>CSV татах</a>` : ''}</form>
      <p class="muted">${d.total} захиалга</p>${d.orders.length ? d.orders.map(orderRow).join('') : '<p class="empty">Захиалга олдсонгүй.</p>'}
      ${pages > 1 ? `<div class="line wrapline">${page > 1 ? `<button class="under" data-a="opage" data-p="${page - 1}">Өмнөх</button>` : ''}<span>${page} / ${pages}</span>${page < pages ? `<button class="under" data-a="opage" data-p="${page + 1}">Дараах</button>` : ''}</div>` : ''}`);
    $('#ofilter').addEventListener('submit', e => { e.preventDefault(); const f = formData(e.target); orders(f.status, f.q.trim(), 1); });
    main.dataset.ostate = JSON.stringify({ status, q });
  }
  async function order(id) {
    const r = await api('orders/' + id); if (!r.ok) { frame('orders', `<p class="notice err">${h(errText(r.data))}</p>`); return; }
    const { order: o, items, history, notes, submissions, actions } = r.data;
    const bank = o.bank_snapshot || {};
    frame('orders', `<a class="under" href="#admin/orders">← Захиалгууд</a><div class="line"><h2>${h(o.reference)}</h2><span class="st ${h(o.status)}">${h(o.status_label)}</span></div>
    <div class="split"><div>
      <div class="paper"><h3>Хэрэглэгч</h3>${row('Нэр', h(o.customer_name))}${row('Утас', `<a href="tel:${h(o.phone)}">${h(o.phone)}</a>`)}${o.email ? row('Имэйл', h(o.email)) : ''}
      ${o.delivery_method === 'pickup' ? row('Хэлбэр', 'Өөрөө авах') : row('Хаяг', h([o.delivery_zone_name, o.city, o.district, o.khoroo, o.address].filter(Boolean).join(', ')))}
      ${o.customer_note ? row('Тайлбар', h(o.customer_note)) : ''}${row('Үүссэн', when(o.created_at))}${o.reservation_expires_at && o.stock_state === 'reserved' ? row('Нөөц дуусах', when(o.reservation_expires_at)) : ''}${row('Нөөцийн төлөв', h(o.stock_state))}</div>
      <div class="paper"><h3>Бараа</h3>${items.map(i => row(`${h(i.product_name)}<small>${h([i.sku, i.size_label, i.flavor, i.quantity + ' × ' + fmt(i.unit_price_mnt)].filter(Boolean).join(' · '))}</small>`, fmt(i.line_total_mnt))).join('')}
      ${row('Барааны дүн', fmt(o.subtotal_mnt))}${row('Хүргэлт', fmt(o.delivery_fee_mnt))}${row('<b>Нийт</b>', fmt(o.total_mnt))}
      <small>Захиалга үүсэх үеийн данс: ${h(bank.bank_name || '—')} · ****${h(String(bank.account_number || '').slice(-4))}</small></div>
      <div class="paper"><h3>Түүх</h3>${history.map(x => row(`${h(x.label)}<small>${h(x.note || '')}${x.admin_name ? ' · ' + h(x.admin_name) : x.actor_type === 'customer' ? ' · хэрэглэгч' : x.actor_type === 'system' ? ' · систем' : ''}</small>`, when(x.created_at))).join('')}</div>
    </div><div>
      <div class="paper"><h3>Төлбөрийн мэдэгдэл</h3>${submissions.length ? submissions.map(s => `<div class="sub">${row(`${when(s.created_at)} · ${h(s.payer_name || 'нэргүй')}${s.payer_bank ? ' · ' + h(s.payer_bank) : ''}<small>Дүн: ${s.amount_mnt != null ? fmt(s.amount_mnt) : '—'} · Утга: ${h(s.transfer_note || '—')}</small>`, `<span class="st ${s.status}">${SUB[s.status]}</span>`)}
        ${s.receipts.length ? s.receipts.map(rc => rc.deleted_at ? `<small>Баримт устгагдсан</small>` : `<div class="line wrapline"><button class="under" data-a="receipt" data-id="${rc.id}" data-type="${h(rc.content_type)}">Баримт харах (${rc.content_type === 'application/pdf' ? 'PDF' : 'зураг'}, ${Math.ceil(rc.size_bytes / 1024)} КБ)</button>
          ${can('receipts.delete') ? `<button class="under danger" data-a="rdelete" data-id="${rc.id}">Устгах</button>` : ''}</div>`).join('') : s.receipt_count ? '<small>Баримт харах эрхгүй</small>' : '<small>Баримт хавсаргаагүй</small>'}
        ${s.status === 'submitted' && actions.reject_payment ? `<button class="under danger" data-a="reject" data-sid="${s.id}">Энэ мэдэгдлийг татгалзах</button>` : ''}
        ${s.review_note ? `<small>Тэмдэглэл: ${h(s.review_note)}${s.reviewer ? ' · ' + h(s.reviewer) : ''}</small>` : ''}</div>`).join('') : '<p class="muted">Хэрэглэгч төлбөрийн мэдэгдэл илгээгээгүй.</p>'}
        <div id="preview"></div>
        ${actions.confirm_payment ? `<form id="confirmPay" class="stack gap"><p class="notice warn small">Банкны аппликэйшн / хуулгаас <b>${fmt(o.total_mnt)}</b>, утга <b>${h(o.reference)}</b> гүйлгээ орсныг өөрөө шалгасны дараа л баталгаажуулна уу. Баримтын зураг дангаараа нотолгоо биш.</p>
          ${area('note', 'Тэмдэглэл (гүйлгээний огноо, сүүлийн 4 орон г.м.)', '', 'maxlength="500"')}<button class="primary" type="submit">Төлбөрийг баталгаажуулах</button></form>` : ''}</div>
      <div class="paper"><h3>Үйлдэл</h3>
        ${actions.next.map(n => `<button class="primary block" data-a="advance" data-to="${n}">→ ${STATUS[n]}</button>`).join('')}
        ${actions.cancel ? `<form id="cancelOrder" class="stack gap">${area('reason', 'Цуцлах шалтгаан', '', 'required minlength="3" maxlength="300"')}${actions.restock_option ? check('restock', 'Барааг үлдэгдэлд буцааж нэмэх', true) : ''}<button class="outline darkline" type="submit">Захиалга цуцлах</button></form>` : ''}
        ${!actions.next.length && !actions.cancel && !actions.confirm_payment ? '<p class="muted">Энэ төлөвт өөр үйлдэл алга.</p>' : ''}<p class="formerr ferr"></p></div>
      <div class="paper"><h3>Дотоод тэмдэглэл</h3>${notes.map(n => `<p><small>${h(n.admin_name)} · ${when(n.created_at)}</small>${h(n.body)}</p>`).join('') || '<p class="muted">Тэмдэглэл алга.</p>'}
        ${can('orders.manage') ? `<form id="addNote" class="stack">${area('body', 'Шинэ тэмдэглэл', '', 'required maxlength="2000"')}<button class="outline darkline" type="submit">Нэмэх</button></form>` : ''}</div>
    </div></div>`);
    const reload = () => order(id);
    $('#confirmPay')?.addEventListener('submit', e => { e.preventDefault(); if (!confirm(`${o.reference}: ${fmt(o.total_mnt)} банкны гүйлгээг шалгаж баталгаажуулсан уу?`)) return;
      submitForm(e.target, async d => { const r = await api(`orders/${id}/confirm-payment`, { method: 'POST', body: { note: d.note } }); if (r.ok) { note('Төлбөр баталгаажлаа.'); reload(); } return r; }); });
    $('#cancelOrder')?.addEventListener('submit', e => { e.preventDefault(); if (!confirm('Захиалгыг цуцлах уу? Буцаах боломжгүй.')) return;
      submitForm(e.target, async d => { const r = await api(`orders/${id}/cancel`, { method: 'POST', body: { reason: d.reason, restock: !!d.restock } }); if (r.ok) { note('Цуцаллаа.'); reload(); } return r; }); });
    $('#addNote')?.addEventListener('submit', e => { e.preventDefault(); submitForm(e.target, async d => { const r = await api(`orders/${id}/notes`, { method: 'POST', body: d }); if (r.ok) reload(); return r; }); });
    main.dataset.order = id;
  }
  const row = (a, b) => `<div class="line row"><span>${a}</span><b>${b}</b></div>`;
  async function showReceipt(id, type) {
    const r = await fetch('api/admin/receipts/' + id, { credentials: 'same-origin', cache: 'no-store' });
    if (!r.ok) { note('Баримт нээж чадсангүй.', true); return; }
    const url = URL.createObjectURL(await r.blob());
    const p = $('#preview');
    p.innerHTML = type === 'application/pdf' ? `<p><a class="under" href="${url}" target="_blank" rel="noopener">PDF-ийг шинэ цонхонд нээх</a></p>` : `<img class="rcpt" src="${url}" alt="Төлбөрийн баримт"><button class="under" data-a="closeprev">Хаах</button>`;
    p.dataset.url = url;
  }

  // ---------- inventory ----------
  async function inventory() {
    const [s, mv] = await Promise.all([api('summary'), api('inventory/movements')]); if (!s.ok) return;
    const vmap = await variantIds();
    frame('inventory', `<p class="muted">«Байгаа» нь агуулахад байгаа нийт тоо. «Нөөцлөгдсөн» нь төлбөр хүлээж буй захиалгад барьсан тоо. Үлдэгдэл баталгаажаагүй бараа худалдаалагдахгүй.</p>
    ${invTable(s.data.inventory, can('inventory.manage') ? i => `<button class="under" data-a="inv" data-v="${vmap[i.sku]}" data-sku="${h(i.sku)}">Засах</button>` : null)}
    <div id="invForm"></div><h3 class="gap">Хөдөлгөөний түүх</h3>
    <div class="table"><table><thead><tr><th>Огноо</th><th>SKU</th><th>Төрөл</th><th>Байгаа ±</th><th>Нөөц ±</th><th>Шалтгаан</th></tr></thead><tbody>
    ${(mv.data.movements || []).map(m => `<tr><td>${when(m.created_at)}</td><td>${h(m.sku)}</td><td>${h(m.kind)}</td><td>${m.on_hand_change}</td><td>${m.reserved_change}</td><td>${h(m.reason)}${m.reference ? ' · ' + h(m.reference) : ''}${m.admin_name ? ' · ' + h(m.admin_name) : ''}</td></tr>`).join('') || '<tr><td colspan="6">Хөдөлгөөн алга.</td></tr>'}</tbody></table></div>`);
  }
  async function variantIds() { const r = await api('products'); const m = {}; for (const p of r.data.products || []) for (const v of p.variants) m[v.sku] = v.id; return m; }
  function invForm(vid, sku) {
    $('#invForm').innerHTML = `<form id="adj" class="editor"><h3 class="span">${h(sku)} үлдэгдэл</h3>
      <label>Үйлдэл<select name="op"><option value="set">Бодит тоог тогтоох (тооллого)</option><option value="increase">Нэмэх (орлого)</option><option value="decrease">Хасах (гэмтэл, алдагдал)</option><option value="threshold">Бага үлдэгдлийн босго</option></select></label>
      ${field('qty', 'Тоо', '', 'inputmode="numeric" min="0"', 'number')}${field('reason', 'Шалтгаан (заавал)', '', 'required minlength="3" maxlength="300"')}
      <p class="formerr ferr span"></p><button class="primary" type="submit">Хадгалах</button><button class="under" type="button" data-a="closeinv">Болих</button></form>`;
    $('#adj').addEventListener('submit', e => { e.preventDefault(); submitForm(e.target, async d => {
      const body = d.op === 'threshold' ? { op: 'threshold', low_stock_threshold: Number(d.qty), reason: d.reason } : { op: d.op, qty: Number(d.qty), reason: d.reason };
      const r = await api('inventory/' + vid, { method: 'POST', body }); if (r.ok) { note('Хадгаллаа.'); inventory(); } return r;
    }); });
    $('#adj').scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  // ---------- products ----------
  let catalogCache = null;
  async function products() {
    const r = await api('products'); if (!r.ok) return;
    catalogCache = r.data;
    frame('products', `${can('products.manage') ? '<button class="primary" data-a="newprod">+ Шинэ бараа</button>' : ''}<div id="pform"></div>
    ${r.data.products.map(p => `<div class="adminrow"><a href="#admin/product/${p.id}">${p.images[0] ? `<img src="${h(p.images[0].url)}" alt="">` : ''}<span><b>${h(p.brand)} · ${h(p.name)}</b><small>${p.variants.map(v => `${h(v.sku)} · ${h(v.size_label)} · ${fmt(v.price_mnt)} · ${v.spec_status === 'owner_confirmed' ? 'үзүүлэлт баталгаажсан' : 'зарын үзүүлэлт'}`).join('<br>')}</small></span></a>
      <span>${p.status === 'archived' ? '<span class="badc">Архивласан</span>' : p.featured ? 'Онцлох' : ''}</span><a class="under" href="#admin/product/${p.id}">Засах</a></div>`).join('')}`);
  }
  function newProductForm() {
    $('#pform').innerHTML = `<form id="np" class="editor"><h3 class="span">Шинэ бараа</h3>${field('brand', 'Брэнд', '', 'required maxlength="80"')}${field('name', 'Нэр', '', 'required maxlength="120"')}
    ${field('category', 'Ангилал', '', 'required maxlength="80" list="cats"')}<datalist id="cats">${catalogCache.categories.map(c => `<option value="${h(c.name)}">`).join('')}</datalist>
    ${field('sku', 'SKU (латин, тоо, -)', '', 'required pattern="[A-Za-z0-9_-]+" maxlength="60"')}${field('size_label', 'Хэмжээ (жишээ: 2.27 кг)', '', 'required maxlength="40"')}${field('flavor', 'Амт', '', 'maxlength="80"')}
    ${field('price_mnt', 'Үнэ (₮, бүхэл тоо)', '', 'required inputmode="numeric" min="1"', 'number')}${field('servings', 'Порц', '', 'min="1"', 'number')}${field('protein_g_per_serving', 'Уураг / порц (г)', '', 'step="0.1" min="0.1"', 'number')}
    ${field('net_weight_g', 'Цэвэр жин (г)', '', 'min="1"', 'number')}${field('source_url', 'Үйлдвэрлэгчийн хуудас (https://)', '', 'maxlength="300"', 'url')}
    ${area('description', 'Тайлбар', '', 'maxlength="4000"')}${area('spec_note', 'Үзүүлэлтийн тэмдэглэл', '', 'maxlength="1000"')}
    <p class="muted span">Шинэ бараа «үлдэгдэл баталгаажаагүй» төлөвтэй үүснэ. Үлдэгдэл хэсэгт бодит тоогоо оруулсны дараа худалдаалагдана.</p>
    <p class="formerr ferr span"></p><button class="primary" type="submit">Үүсгэх</button><button class="under" type="button" data-a="closepf">Болих</button></form>`;
    $('#np').addEventListener('submit', e => { e.preventDefault(); submitForm(e.target, async d => {
      const num = k => d[k] === '' ? null : Number(d[k]);
      const r = await api('products', { method: 'POST', body: { brand: d.brand, name: d.name, category: d.category, description: d.description, spec_note: d.spec_note, source_url: d.source_url,
        variant: { sku: d.sku, size_label: d.size_label, flavor: d.flavor, price_mnt: num('price_mnt'), servings: num('servings'), protein_g_per_serving: num('protein_g_per_serving'), net_weight_g: num('net_weight_g') } } });
      if (r.ok) { note('Бараа үүслээ.'); location.hash = 'admin/product/' + r.data.id; } return r;
    }); });
  }
  async function product(id) {
    const r = await api('products'); if (!r.ok) return;
    const p = r.data.products.find(x => x.id === Number(id));
    if (!p) { frame('products', '<p class="notice err">Бараа олдсонгүй.</p>'); return; }
    const edit = can('products.manage');
    const dis = edit ? '' : 'disabled';
    frame('products', `<a class="under" href="#admin/products">← Бараа</a><h2>${h(p.brand)} · ${h(p.name)}</h2>
    <form id="pe" class="editor"><fieldset class="span editor plain" ${dis}>${field('brand', 'Брэнд', p.brand, 'required maxlength="80"')}${field('name', 'Нэр', p.name, 'required maxlength="120"')}
    ${field('category', 'Ангилал', p.category, 'required maxlength="80"')}${field('sort', 'Эрэмбэ', p.sort, '', 'number')}${field('source_url', 'Үйлдвэрлэгчийн хуудас', p.source_url || '', 'maxlength="300"', 'url')}
    ${check('featured', 'Нүүрэнд онцлох', p.featured)}${area('description', 'Тайлбар', p.description, 'maxlength="4000"')}${area('spec_note', 'Үзүүлэлтийн тэмдэглэл (хэрэглэгчид харагдана)', p.spec_note, 'maxlength="1000"')}${area('usage_note', 'Хэрэглэх заавар', p.usage_note, 'maxlength="1000"')}
    ${p.variants.map(v => `<div class="span variant"><h3>${h(v.sku)} <small>${h(v.availability)}</small></h3><div class="editor plain">
      ${field(`v${v.id}_size_label`, 'Хэмжээ', v.size_label, 'required maxlength="40"')}${field(`v${v.id}_flavor`, 'Амт', v.flavor, 'maxlength="80"')}
      ${field(`v${v.id}_price_mnt`, 'Үнэ (₮)', v.price_mnt, 'required min="1"', 'number')}${field(`v${v.id}_servings`, 'Порц', v.servings ?? '', 'min="1"', 'number')}
      ${field(`v${v.id}_protein_g_per_serving`, 'Уураг / порц (г)', v.protein_g_per_serving ?? '', 'step="0.1"', 'number')}${field(`v${v.id}_net_weight_g`, 'Цэвэр жин (г)', v.net_weight_g ?? '', '', 'number')}
      <label>Үзүүлэлтийн эх сурвалж<select name="v${v.id}_spec_status"><option value="advertised" ${v.spec_status === 'advertised' ? 'selected' : ''}>Зарын үзүүлэлт (баталгаажаагүй)</option><option value="owner_confirmed" ${v.spec_status === 'owner_confirmed' ? 'selected' : ''}>Бодит савлагаагаар баталсан</option></select></label>
      <label>Худалдааны горим<select name="v${v.id}_availability_mode">${Object.entries(MODE).map(([k, t]) => `<option value="${k}" ${v.availability_mode === k ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      ${check(`v${v.id}_active`, 'Идэвхтэй', v.active)}</div></div>`).join('')}
    <p class="muted span">«Захиалгаар» горимыг эзэн зөвшөөрсөн үед л сонгоно. Үнэ өөрчлөхөд өмнөх захиалгын үнэ өөрчлөгдөхгүй.</p>
    <p class="formerr ferr span"></p>${edit ? '<button class="primary" type="submit">Хадгалах</button>' : ''}</fieldset></form>
    <div class="paper"><h3>Зураг</h3><div class="thumbs wrapline">${p.images.map(i => `<figure><img src="${h(i.url)}" alt="${h(i.alt)}"><figcaption>${i.role === 'primary' ? 'Үндсэн' : 'Нэмэлт'}${edit ? ` · <button class="under danger" data-a="imgdel" data-id="${i.id}">Устгах</button>` : ''}</figcaption></figure>`).join('')}</div>
    ${edit && !me.media_upload ? '<p class="muted">Зураг байршуулах сан (R2) холбогдоогүй тул шинэ зургийг GitHub дээрх public/assets хавтсаар нэмнэ.</p>' : ''}
    ${edit && me.media_upload ? `<form id="imgup" class="editor plain">${field('image', 'Зураг (JPG, PNG, WebP · 5 МБ хүртэл)', '', 'required accept="image/jpeg,image/png,image/webp"', 'file')}${field('alt', 'Тайлбар (alt)', '', 'maxlength="200"')}
      <label>Төрөл<select name="role"><option value="gallery">Нэмэлт</option><option value="primary">Үндсэн</option></select></label><p class="formerr ferr span"></p><button class="outline darkline" type="submit">Байршуулах</button></form>
      <p class="muted">Зөвхөн бодит савлагааны, эрхтэй зураг байршуулна уу.</p>` : ''}</div>
    ${edit ? `<div class="paper"><h3>Хувилбар нэмэх (өөр хэмжээ, амт)</h3><form id="addv" class="editor plain">${field('sku', 'SKU', '', 'required pattern="[A-Za-z0-9_-]+"')}${field('size_label', 'Хэмжээ', '', 'required')}${field('flavor', 'Амт')}${field('price_mnt', 'Үнэ (₮)', '', 'required min="1"', 'number')}${field('servings', 'Порц', '', 'min="1"', 'number')}<p class="formerr ferr span"></p><button class="outline darkline" type="submit">Нэмэх</button></form></div>
    <div class="paper"><h3>${p.status === 'archived' ? 'Архиваас гаргах' : 'Архивлах'}</h3><p class="muted">Архивласан бараа дэлгүүрт харагдахгүй. Өмнөх захиалгын түүх хадгалагдана.</p><button class="outline darkline" data-a="archive" data-to="${p.status === 'archived' ? 'active' : 'archived'}">${p.status === 'archived' ? 'Идэвхжүүлэх' : 'Архивлах'}</button></div>` : ''}`);
    if (!edit) return;
    const reload = () => product(id);
    $('#pe').addEventListener('submit', e => { e.preventDefault(); submitForm(e.target, async d => {
      const n = k => d[k] === '' || d[k] === undefined ? null : Number(d[k]);
      const body = { brand: d.brand, name: d.name, category: d.category, sort: Number(d.sort) || 0, source_url: d.source_url, featured: !!d.featured, description: d.description, spec_note: d.spec_note, usage_note: d.usage_note,
        variants: p.variants.map(v => ({ id: v.id, size_label: d[`v${v.id}_size_label`], flavor: d[`v${v.id}_flavor`], price_mnt: n(`v${v.id}_price_mnt`), servings: n(`v${v.id}_servings`),
          protein_g_per_serving: n(`v${v.id}_protein_g_per_serving`), net_weight_g: n(`v${v.id}_net_weight_g`), spec_status: d[`v${v.id}_spec_status`], availability_mode: d[`v${v.id}_availability_mode`], active: !!d[`v${v.id}_active`] })) };
      const changed = p.variants.filter(v => Number(d[`v${v.id}_price_mnt`]) !== v.price_mnt);
      if (changed.length && !confirm(changed.map(v => `${v.sku}: ${fmt(v.price_mnt)} → ${fmt(d[`v${v.id}_price_mnt`])}`).join('\n') + '\n\nҮнийг өөрчлөх үү?')) return null;
      const r = await api('products/' + id, { method: 'PATCH', body }); if (r.ok) { note('Хадгаллаа.'); reload(); } return r;
    }); });
    $('#imgup')?.addEventListener('submit', e => { e.preventDefault(); const f = e.target; submitForm(f, async () => {
      const fd = new FormData(f); const r = await api(`products/${id}/images`, { method: 'POST', form: fd }); if (r.ok) { note('Зураг нэмэгдлээ.'); reload(); } return r; }); });
    $('#addv').addEventListener('submit', e => { e.preventDefault(); submitForm(e.target, async d => {
      const r = await api(`products/${id}/variants`, { method: 'POST', body: { sku: d.sku, size_label: d.size_label, flavor: d.flavor, price_mnt: Number(d.price_mnt), servings: d.servings ? Number(d.servings) : null } });
      if (r.ok) { note('Хувилбар нэмэгдлээ.'); reload(); } return r; }); });
    main.dataset.product = id;
  }

  // ---------- settings ----------
  async function settings() {
    const r = await api('settings'); if (!r.ok) return;
    const { settings: s, zones, checklist: c } = r.data, edit = can('settings.manage');
    const form = (id, title, inner, hint = '') => `<form id="${id}" class="editor"><h3 class="span">${title}</h3>${hint ? `<p class="muted span">${hint}</p>` : ''}<fieldset class="span editor plain" ${edit ? '' : 'disabled'}>${inner}<p class="formerr ferr span"></p>${edit ? '<button class="primary" type="submit">Хадгалах</button>' : ''}</fieldset></form>`;
    frame('settings', `<div class="split"><div>
    ${can('bank.manage') ? form('bank', 'Банкны данс', `${field('bank_name', 'Банкны нэр', s.bank.bank_name, 'maxlength="80"')}${field('account_holder', 'Данс эзэмшигч', s.bank.account_holder, 'maxlength="120"')}
      ${field('account_number', 'Дансны дугаар (IBAN)', s.bank.account_number, 'maxlength="40" autocapitalize="characters" pattern="(MN|mn)?[0-9 -]*"')}${area('instructions', 'Нэмэлт заавар (заавал биш)', s.bank.instructions, 'maxlength="600"')}
      ${field('password', 'Өөрийн нууц үг (баталгаажуулалт)', '', 'required autocomplete="current-password"', 'password')}`, 'Зөвхөн дэлгүүрийн албан ёсны дансыг оруулна. Өөрчлөх бүрт онлайн захиалга автоматаар зогсож, эзэн дахин идэвхжүүлнэ.') : `<p class="muted">Банкны мэдээллийг зөвхөн эзэн өөрчилнө.</p>`}
    ${form('contact', 'Холбоо барих', `${field('phone', 'Утас (8 орон)', s.contact.phone, 'required pattern="[5-9][0-9]{7}"')}${field('instagram', 'Instagram хэрэглэгчийн нэр', s.contact.instagram, 'pattern="[A-Za-z0-9._]*"')}${field('email', 'Имэйл', s.contact.email, '', 'email')}${check('confirmed', 'Энэ дугаарыг албан ёсны дугаар гэж баталж байна', s.contact.confirmed)}`)}
    ${form('ordering', 'Захиалгын тохиргоо', `${field('reservation_hours', 'Төлбөр хүлээх хугацаа (цаг)', s.ordering.reservation_hours, 'required min="1" max="336"', 'number')}${field('max_qty_per_item', 'Нэг бараанаас дээд тоо', s.ordering.max_qty_per_item, 'required min="1" max="100"', 'number')}
      ${field('receipt_max_mb', 'Баримтын дээд хэмжээ (МБ)', s.ordering.receipt_max_mb, 'required min="1" max="20"', 'number')}${field('receipt_retention_days', 'Баримт хадгалах хоног (0 = устгахгүй)', s.ordering.receipt_retention_days, 'min="0" max="3650"', 'number')}
      ${check('reservation_confirmed', 'Төлбөр хүлээх хугацааг бизнесийн журам болгон баталж байна', s.ordering.reservation_confirmed)}`, 'Төлбөр хугацаандаа ирэхгүй бол захиалга автоматаар цуцлагдаж, нөөцөлсөн бараа чөлөөлөгдөнө.')}
    ${form('pickup', 'Дэлгүүрээс өөрөө авах', `${check('enabled', 'Өөрөө авахыг идэвхжүүлэх (эзэн баталсан үед)', s.pickup.enabled)}${area('details', 'Хаяг, цаг', s.pickup.details, 'maxlength="500"')}`)}
    <div class="paper"><h3>Хүргэлтийн бүс</h3>${zones.map(z => zoneForm(z, edit)).join('')}${edit ? `<h3 class="gap">Шинэ бүс</h3>${zoneForm({ id: '', name: '', fee_mnt: '', eta_text: '', active: 1, sort: 0 }, true)}` : ''}</div>
    </div><div>${checklist(c)}
    ${form('policies', 'Журам', `${area('delivery', 'Хүргэлтийн журам', s.policies.delivery, 'maxlength="4000" rows="5"')}${area('returns', 'Буцаалт ба цуцлалт', s.policies.returns, 'maxlength="8000" rows="6"')}${area('privacy', 'Нууцлалын бодлого', s.policies.privacy, 'maxlength="8000" rows="8"')}`, 'Хуулийн зөвлөхтэйгээ хянуулсан эцсийн текстийг оруулна уу.')}
    ${form('homepage', 'Нүүр хуудасны текст', `${field('kicker', 'Дээд мөр', s.homepage.kicker, 'maxlength="60"')}${field('title', 'Гарчиг 1', s.homepage.title, 'required maxlength="40"')}${field('line', 'Гарчиг 2 (цэнхэр)', s.homepage.line, 'maxlength="40"')}${field('subtitle', 'Дэд мөр', s.homepage.subtitle, 'maxlength="140"')}${field('promo', 'Урамшууллын мэдэгдэл (хоосон бол харагдахгүй)', s.homepage.promo, 'maxlength="140"')}${field('soldout_note', 'Дууссан барааны тайлбар (жишээ нь «Удахгүй ирнэ»)', s.homepage.soldout_note || '', 'maxlength="60"')}`)}
    ${form('launch', 'Зураг, видеоны эрх', `${check('media_rights_confirmed', 'Сайтад ашигласан бүх зураг, видеог арилжааны зориулалтаар ашиглах эрхтэйг баталж байна', s.launch.media_rights_confirmed)}`, 'Дэлгэрэнгүй: credits.html болон QA тайлан.')}
    </div></div>`);
    const after = () => settings();
    bindChecklist(after);
    if (!edit) return;
    const put = (key, body) => api('settings/' + key, { method: 'PUT', body });
    const bind = (id, fn) => $('#' + id)?.addEventListener('submit', e => { e.preventDefault(); submitForm(e.target, async d => { const r = await fn(d); if (r?.ok) { note(r.data.ordering_paused ? 'Хадгаллаа. Онлайн захиалга түр зогслоо — дахин идэвхжүүлнэ үү.' : 'Хадгаллаа.'); after(); } return r; }); });
    bind('bank', d => put('bank', d));
    bind('contact', d => put('contact', { ...d, confirmed: !!d.confirmed }));
    bind('ordering', d => put('ordering', { reservation_hours: Number(d.reservation_hours), max_qty_per_item: Number(d.max_qty_per_item), receipt_max_mb: Number(d.receipt_max_mb), receipt_retention_days: Number(d.receipt_retention_days) || 0, reservation_confirmed: !!d.reservation_confirmed }));
    bind('pickup', d => put('pickup', { enabled: !!d.enabled, details: d.details }));
    bind('policies', d => put('policies', d));
    bind('homepage', d => put('homepage', d));
    bind('launch', d => put('launch', { media_rights_confirmed: !!d.media_rights_confirmed }));
    $$('.zone').forEach(f => f.addEventListener('submit', e => { e.preventDefault(); submitForm(f, async d => {
      const zid = f.dataset.id; const body = { name: d.name, fee_mnt: Number(d.fee_mnt), eta_text: d.eta_text, active: !!d.active, sort: Number(d.sort) || 0 };
      const r = await api('delivery-zones' + (zid ? '/' + zid : ''), { method: zid ? 'PUT' : 'POST', body }); if (r.ok) { note('Хадгаллаа.'); after(); } return r; }); }));
  }
  const zoneForm = (z, edit) => `<form class="zone editor plain" data-id="${z.id}"><fieldset class="span editor plain" ${edit ? '' : 'disabled'}>${field('name', 'Бүсийн нэр', z.name, 'required maxlength="120"')}${field('fee_mnt', 'Хүргэлтийн үнэ (₮)', z.fee_mnt, 'required min="0"', 'number')}
    ${field('eta_text', 'Хугацаа (жишээ: 24-48 цаг)', z.eta_text, 'maxlength="200"')}${field('sort', 'Эрэмбэ', z.sort, '', 'number')}${check('active', 'Идэвхтэй', z.active)}<p class="formerr ferr span"></p>${edit ? `<button class="outline darkline" type="submit">${z.id ? 'Хадгалах' : 'Нэмэх'}</button>` : ''}</fieldset></form>`;

  // ---------- staff, audit, account ----------
  async function staff() {
    const r = await api('staff'); if (!r.ok) return;
    frame('staff', `<div class="table"><table><thead><tr><th>Нэр</th><th>Эрх</th><th>Төлбөр шалгах</th><th>Төлөв</th><th>Сүүлд нэвтэрсэн</th><th></th></tr></thead><tbody>
    ${r.data.staff.map(u => `<tr><td><b>${h(u.display_name)}</b><small>${h(u.username)}</small></td><td>${u.role === 'owner' ? 'Эзэн' : 'Борлуулалт'}</td><td>${u.can_verify_payments ? 'Тийм' : 'Үгүй'}</td>
      <td>${u.active ? 'Идэвхтэй' : '<span class="badc">Хаасан</span>'}${u.locked_until && Date.parse(u.locked_until) > Date.now() ? '<small>түр түгжигдсэн</small>' : ''}</td><td>${when(u.last_login_at)}</td>
      <td>${u.id !== me.user.id ? `<button class="under" data-a="staffedit" data-id="${u.id}" data-name="${h(u.username)}" data-active="${u.active}" data-verify="${u.can_verify_payments}" data-role="${u.role}">Засах</button>` : 'Та'}</td></tr>`).join('')}</tbody></table></div>
    <div id="sform"></div>
    <form id="ns" class="editor"><h3 class="span">Шинэ ажилтан</h3>${field('username', 'Нэвтрэх нэр', '', 'required pattern="[A-Za-z0-9._-]{3,40}" autocomplete="off"')}${field('display_name', 'Харагдах нэр', '', 'required maxlength="80"')}
    ${field('password', 'Түр нууц үг (12+)', '', 'required minlength="12" autocomplete="new-password"', 'password')}<label>Эрх<select name="role"><option value="sales">Борлуулалт</option><option value="owner">Эзэн</option></select></label>
    ${check('can_verify_payments', 'Төлбөр шалгаж баталгаажуулах эрхтэй', false)}${field('owner_password', 'Таны нууц үг', '', 'required autocomplete="current-password"', 'password')}<p class="formerr ferr span"></p><button class="primary" type="submit">Нэмэх</button></form>`);
    $('#ns').addEventListener('submit', e => { e.preventDefault(); submitForm(e.target, async d => {
      const r2 = await api('staff', { method: 'POST', body: { ...d, can_verify_payments: !!d.can_verify_payments } }); if (r2.ok) { note('Ажилтан нэмэгдлээ.'); staff(); } return r2; }); });
  }
  function staffForm(b) {
    const d = b.dataset;
    $('#sform').innerHTML = `<form id="se" class="editor"><h3 class="span">${h(d.name)}</h3>${check('active', 'Идэвхтэй', d.active === '1')}${check('can_verify_payments', 'Төлбөр баталгаажуулах эрх', d.verify === '1')}
      <label>Эрх<select name="role"><option value="sales" ${d.role === 'sales' ? 'selected' : ''}>Борлуулалт</option><option value="owner" ${d.role === 'owner' ? 'selected' : ''}>Эзэн</option></select></label>
      ${field('password', 'Шинэ нууц үг (солих бол)', '', 'minlength="12" autocomplete="new-password"', 'password')}${field('owner_password', 'Таны нууц үг', '', 'required autocomplete="current-password"', 'password')}
      <p class="formerr ferr span"></p><button class="primary" type="submit">Хадгалах</button></form>`;
    $('#se').addEventListener('submit', e => { e.preventDefault(); submitForm(e.target, async f => {
      const body = { active: !!f.active, can_verify_payments: !!f.can_verify_payments, role: f.role, owner_password: f.owner_password };
      if (f.password) body.password = f.password;
      const r = await api('staff/' + d.id, { method: 'PATCH', body }); if (r.ok) { note('Хадгаллаа.'); staff(); } return r; }); });
  }
  async function audit() {
    const r = await api('audit'); if (!r.ok) return;
    frame('audit', `<p class="muted">Сүүлийн 100 үйлдэл. Нууц үг, токен, дансны бүтэн дугаар бүртгэгдэхгүй.</p><div class="table"><table><thead><tr><th>Огноо</th><th>Хэн</th><th>Үйлдэл</th><th>Объект</th><th>Дэлгэрэнгүй</th></tr></thead><tbody>
    ${r.data.entries.map(a => `<tr><td>${when(a.created_at)}</td><td>${h(a.admin_name || 'систем')}</td><td>${h(a.action)}</td><td>${h(a.entity_type || '')} ${h(a.entity_id || '')}</td><td><small class="mono">${h((a.details || '').slice(0, 300))}</small></td></tr>`).join('')}</tbody></table></div>`);
  }
  function account() {
    frame('account', `<form id="pw" class="editor"><h3 class="span">Нууц үг солих</h3>${field('current_password', 'Одоогийн нууц үг', '', 'required autocomplete="current-password"', 'password')}${field('new_password', 'Шинэ нууц үг (12+)', '', 'required minlength="12" autocomplete="new-password"', 'password')}
    <p class="muted span">Солиход бусад төхөөрөмж дээрх нэвтрэлт хаагдана.</p><p class="formerr ferr span"></p><button class="primary" type="submit">Солих</button></form>
    <div class="paper"><h3>Эрх</h3><p class="mono small">${me.permissions.map(h).join(', ')}</p></div>`);
    $('#pw').addEventListener('submit', e => { e.preventDefault(); submitForm(e.target, async d => { const r = await api('password', { method: 'POST', body: d }); if (r.ok) { note('Нууц үг солигдлоо.'); e.target.reset(); } return r; }); });
  }

  // ---------- router & events ----------
  async function route() {
    const [, a = '', b = ''] = decodeURIComponent(location.hash.slice(1)).split('/');
    if (!me && !(await loadMe())) return showLogin();
    if (!poll) poll = setInterval(refreshBadge, 60000);
    document.title = 'BSS Админ';
    if (a === 'orders') return orders(STATUS[b] || b === 'unread' || b === 'action' ? b : '');
    if (a === 'order') return order(Number(b));
    if (a === 'inventory') return inventory();
    if (a === 'products') return products();
    if (a === 'product') return product(Number(b));
    if (a === 'settings' && can('settings.view')) return settings();
    if (a === 'staff' && can('staff.manage')) return staff();
    if (a === 'audit' && can('audit.view')) return audit();
    if (a === 'account') return account();
    await dashboard();
  }
  // Every admin form is sent by script. Never let the browser submit one by itself: that would reload the page
  // and could put typed values (passwords too) into the address bar.
  main.addEventListener('submit', e => { if (document.body.classList.contains('admin')) e.preventDefault(); }, true);
  main.addEventListener('click', async e => {
    if (!document.body.classList.contains('admin')) return;
    const el = e.target.closest('[data-a]'); if (!el) return;
    const a = el.dataset.a, id = el.dataset.id;
    if (a === 'logout') { await api('logout', { method: 'POST' }); me = null; csrf = ''; stopPoll(); showLogin('Гарлаа.'); }
    else if (a === 'opage') { const s = JSON.parse(main.dataset.ostate || '{}'); orders(s.status || '', s.q || '', Number(el.dataset.p)); }
    else if (a === 'receipt') showReceipt(id, el.dataset.type);
    else if (a === 'closeprev') { const p = $('#preview'); URL.revokeObjectURL(p.dataset.url); p.innerHTML = ''; }
    else if (a === 'rdelete') { const reason = prompt('Баримт устгах шалтгаан:'); if (!reason) return; const r = await api(`receipts/${id}/delete`, { method: 'POST', body: { reason } }); if (r.ok) order(main.dataset.order); else note(errText(r.data), true); }
    else if (a === 'reject') { const reason = prompt('Татгалзах шалтгаан (хэрэглэгчид харагдахгүй, дотоод тэмдэглэл):'); if (!reason) return;
      const r = await api(`orders/${main.dataset.order}/reject-payment`, { method: 'POST', body: { submission_id: Number(el.dataset.sid), note: reason } }); if (r.ok) { note('Татгалзлаа. Захиалга төлбөр хүлээх төлөвт буцлаа.'); order(main.dataset.order); } else note(errText(r.data), true); }
    else if (a === 'advance') { if (!confirm(`Төлөвийг «${STATUS[el.dataset.to]}» болгох уу?`)) return;
      const r = await api(`orders/${main.dataset.order}/status`, { method: 'POST', body: { to: el.dataset.to } }); if (r.ok) { note('Шинэчиллээ.'); order(main.dataset.order); } else note(errText(r.data), true); }
    else if (a === 'inv') invForm(el.dataset.v, el.dataset.sku);
    else if (a === 'closeinv') $('#invForm').innerHTML = '';
    else if (a === 'newprod') newProductForm();
    else if (a === 'closepf') $('#pform').innerHTML = '';
    else if (a === 'imgdel') { if (!confirm('Зургийг устгах уу?')) return; const r = await api(`images/${id}/delete`, { method: 'POST' }); if (r.ok) product(main.dataset.product); else note(errText(r.data), true); }
    else if (a === 'archive') { if (!confirm(el.dataset.to === 'archived' ? 'Барааг архивлах уу? Дэлгүүрт харагдахгүй болно.' : 'Барааг идэвхжүүлэх үү?')) return;
      const r = await api('products/' + main.dataset.product, { method: 'PATCH', body: { status: el.dataset.to } }); if (r.ok) product(main.dataset.product); else note(errText(r.data), true); }
    else if (a === 'staffedit') staffForm(el);
  });
  addEventListener('hashchange', () => { if (!location.hash.startsWith('#admin')) { stopPoll(); document.title = 'BSS'; } });
  window.BSSAdmin = { render: () => route() };
})();
