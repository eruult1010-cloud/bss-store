// BSS Stage F · Cloudflare Worker entry: API router, private media, scheduled maintenance.
import { HttpError, json, withSecurityHeaders, ipHash, readJson, sameOriginCheck } from './util.js';
import { getSettings, launchChecklist, publicSettings } from './settings.js';
import { loadCatalog, shapePublic } from './catalog.js';
import { createOrder, getOrderForCustomer, submitPayment, quoteHandler, expireReservations } from './orders.js';
import { login, logout, requireAdmin, setupOwner, setupStatus } from './auth.js';
import * as A from './admin.js';
import { dispatchPending } from './notify.js';
import { ensureMigrated } from './migrate.js';
import { deleteReceiptBody } from './storage.js';

const id = s => { const n = Number(s); if (!Number.isInteger(n) || n < 1) throw new HttpError(404, 'not_found'); return n; };

async function catalogHandler(env) {
  const settings = await getSettings(env);
  const [catalog, checklist, zones] = await Promise.all([
    loadCatalog(env), launchChecklist(env, settings),
    env.DB.prepare(`SELECT id, name, fee_mnt, eta_text FROM delivery_zones WHERE active = 1 ORDER BY sort, id`).all(),
  ]);
  return json({ products: shapePublic(catalog, settings.ordering.max_qty_per_item), settings: { ...publicSettings(settings, checklist), zones: zones.results } },
    200, { 'Cache-Control': 'public, max-age=15' });
}

async function api(request, env, ctx, url) {
  const p = url.pathname.replace(/\/+$/, ''), m = request.method;
  let r;
  // public
  if (p === '/api/health' && m === 'GET') return json({ ok: true, env: env.ENVIRONMENT || 'unknown' });
  if (p === '/api/catalog' && m === 'GET') return catalogHandler(env);
  if (p === '/api/quote' && m === 'POST') { sameOriginCheck(request, env); return quoteHandler(env, request); }
  if (p === '/api/orders' && m === 'POST') { sameOriginCheck(request, env); return createOrder(env, request, ctx); }
  if ((r = p.match(/^\/api\/orders\/(BSS-[0-9A-Z]{4}-[0-9A-Z]{4})$/)) && m === 'GET') return getOrderForCustomer(env, request, r[1]);
  if ((r = p.match(/^\/api\/orders\/(BSS-[0-9A-Z]{4}-[0-9A-Z]{4})\/payments$/)) && m === 'POST') { sameOriginCheck(request, env); return submitPayment(env, request, r[1]); }
  // admin auth
  if (p === '/api/admin/setup' && m === 'GET') return setupStatus(env);
  if (p === '/api/admin/setup' && m === 'POST') return setupOwner(env, request);
  if (p === '/api/admin/login' && m === 'POST') return login(env, request);
  if (p === '/api/admin/logout' && m === 'POST') return logout(env, request);
  if (!p.startsWith('/api/admin/')) throw new HttpError(404, 'not_found');

  const user = await requireAdmin(env, request);
  const ip = await ipHash(env, request);
  const rest = p.slice('/api/admin'.length);
  if (rest === '/me' && m === 'GET') return A.me(env, user);
  if (rest === '/password' && m === 'POST') return A.changeOwnPassword(env, request, user);
  if (rest === '/summary' && m === 'GET') return A.summary(env, user);
  if (rest === '/orders' && m === 'GET') return A.listOrders(env, user, url);
  if (rest === '/orders.csv' && m === 'GET') return A.exportCsv(env, user, url);
  if ((r = rest.match(/^\/orders\/(\d+)$/)) && m === 'GET') return A.getOrder(env, user, id(r[1]));
  if ((r = rest.match(/^\/orders\/(\d+)\/(confirm-payment|reject-payment|status|cancel|notes)$/)) && m === 'POST') return A.orderAction(env, user, id(r[1]), r[2], request, ip);
  if ((r = rest.match(/^\/receipts\/(\d+)$/)) && m === 'GET') return A.getReceipt(env, user, id(r[1]), ip);
  if ((r = rest.match(/^\/receipts\/(\d+)\/delete$/)) && m === 'POST') return A.deleteReceipt(env, user, id(r[1]), request, ip);
  if (rest === '/products' && m === 'GET') return A.listProducts(env, user);
  if (rest === '/products' && m === 'POST') return A.createProduct(env, user, request, ip);
  if ((r = rest.match(/^\/products\/(\d+)$/)) && m === 'PATCH') return A.updateProduct(env, user, id(r[1]), request, ip);
  if ((r = rest.match(/^\/products\/(\d+)\/variants$/)) && m === 'POST') return A.addVariant(env, user, id(r[1]), request, ip);
  if ((r = rest.match(/^\/products\/(\d+)\/images$/)) && m === 'POST') return A.uploadProductImage(env, user, id(r[1]), request, ip);
  if ((r = rest.match(/^\/images\/(\d+)\/delete$/)) && m === 'POST') return A.deleteProductImage(env, user, id(r[1]), ip);
  if ((r = rest.match(/^\/inventory\/(\d+)$/)) && m === 'POST') return A.adjustInventory(env, user, id(r[1]), request, ip);
  if (rest === '/inventory/movements' && m === 'GET') return A.movements(env, user, url);
  if (rest === '/settings' && m === 'GET') return A.getAllSettings(env, user);
  if ((r = rest.match(/^\/settings\/([a-z]+)$/)) && m === 'PUT') return A.putSetting(env, user, r[1], request, ip);
  if (rest === '/ordering' && m === 'POST') return A.setOrderingLive(env, user, request, ip);
  if (rest === '/delivery-zones' && m === 'POST') return A.upsertZone(env, user, null, request, ip);
  if ((r = rest.match(/^\/delivery-zones\/(\d+)$/)) && m === 'PUT') return A.upsertZone(env, user, id(r[1]), request, ip);
  if (rest === '/staff' && m === 'GET') return A.listStaff(env, user);
  if (rest === '/staff' && m === 'POST') return A.createStaff(env, user, request, ip);
  if ((r = rest.match(/^\/staff\/(\d+)$/)) && m === 'PATCH') return A.updateStaff(env, user, id(r[1]), request, ip);
  if (rest === '/audit' && m === 'GET') return A.auditLog(env, user, url);
  throw new HttpError(404, 'not_found');
}

// Public product images uploaded through the admin (MEDIA bucket). Receipts live in a different, private bucket
// and are only reachable through the authenticated /api/admin/receipts/:id route.
async function media(request, env, url) {
  const key = decodeURIComponent(url.pathname.slice('/media/'.length));
  if (!env.MEDIA || !/^products\/\d+\/[0-9a-f-]{36}\.(webp|jpg|png)$/.test(key)) return new Response('Not found', { status: 404 });
  const obj = await env.MEDIA.get(key);
  if (!obj) return new Response('Not found', { status: 404 });
  return new Response(obj.body, { headers: { 'Content-Type': obj.httpMetadata?.contentType || 'application/octet-stream', 'Cache-Control': 'public, max-age=31536000, immutable',
    'X-Content-Type-Options': 'nosniff', ETag: obj.httpEtag } });
}

function corsHeaders(request, env) {
  const origin = request.headers.get('Origin');
  const allowed = String(env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  if (!origin || !allowed.includes(origin)) return {};
  return { 'Access-Control-Allow-Origin': origin, 'Vary': 'Origin', 'Access-Control-Allow-Headers': 'Content-Type, Idempotency-Key, X-Order-Token',
    'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Max-Age': '600' };
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    try {
      if (url.pathname.startsWith('/api/')) {
        await ensureMigrated(env);
        const cors = url.pathname.startsWith('/api/admin/') ? {} : corsHeaders(request, env);
        if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
        const res = await api(request, env, ctx, url);
        return withSecurityHeaders(res, cors);
      }
      if (url.pathname.startsWith('/media/')) return media(request, env, url);
      return env.ASSETS.fetch(request);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.code, message: e.message !== e.code ? e.message : undefined, ...e.extra }, e.status);
      console.error('Unhandled error', e?.message); // never log request bodies, tokens or personal data
      return json({ error: 'server_error', message: 'Серверийн алдаа гарлаа. Дахин оролдоно уу.' }, 500);
    }
  },

  // Cron: expire unpaid reservations, deliver queued notifications, apply receipt retention, prune rate-limit rows and old sessions.
  async scheduled(event, env, ctx) {
    ctx.waitUntil((async () => {
      await ensureMigrated(env);
      await expireReservations(env, 100);
      await dispatchPending(env).catch(() => {});
      await env.DB.prepare(`DELETE FROM rate_limits WHERE window_start < ?`).bind(Math.floor(Date.now() / 1000) - 86400).run();
      await env.DB.prepare(`DELETE FROM admin_sessions WHERE expires_at < ? OR revoked_at IS NOT NULL AND revoked_at < ?`).bind(new Date().toISOString(), new Date(Date.now() - 7 * 864e5).toISOString()).run();
      const s = await getSettings(env, ['ordering']);
      const days = Number(s.ordering.receipt_retention_days) || 0;
      if (days > 0) {
        const cutoff = new Date(Date.now() - days * 864e5).toISOString();
        const { results } = await env.DB.prepare(`SELECT r.id, r.r2_key FROM payment_receipts r JOIN orders o ON o.id = r.order_id
          WHERE r.deleted_at IS NULL AND r.created_at < ? AND o.status IN ('completed','cancelled') LIMIT 200`).bind(cutoff).all();
        for (const r of results) {
          await deleteReceiptBody(env, r.r2_key);
          await env.DB.prepare(`UPDATE payment_receipts SET deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), deleted_reason = 'retention' WHERE id = ?`).bind(r.id).run();
        }
      }
    })());
  },
};
