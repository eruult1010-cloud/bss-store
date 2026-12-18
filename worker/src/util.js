// Shared helpers: responses, validation, crypto, rate limiting, audit.
const enc = new TextEncoder();

export class HttpError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message || code);
    this.status = status; this.code = code; this.extra = extra;
  }
}

export const nowIso = () => new Date().toISOString();
export const addHours = (h, from = Date.now()) => new Date(from + h * 3600e3).toISOString();

const baseHeaders = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
};

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...baseHeaders, ...headers },
  });
}

export function withSecurityHeaders(res, extra = {}) {
  const r = new Response(res.body, res);
  for (const [k, v] of Object.entries({ ...baseHeaders, ...extra })) if (!r.headers.has(k)) r.headers.set(k, v);
  return r;
}

export async function readJson(request, maxBytes = 32 * 1024) {
  const type = request.headers.get('Content-Type') || '';
  if (!type.includes('application/json')) throw new HttpError(415, 'unsupported_media_type', 'JSON хүлээж байна');
  const len = Number(request.headers.get('Content-Length') || 0);
  if (len > maxBytes) throw new HttpError(413, 'payload_too_large');
  const text = await request.text();
  if (text.length > maxBytes) throw new HttpError(413, 'payload_too_large');
  try { const v = JSON.parse(text); if (!v || typeof v !== 'object' || Array.isArray(v)) throw 0; return v; }
  catch { throw new HttpError(400, 'invalid_json'); }
}

// ---------- validation ----------
export function str(v, { field, min = 0, max = 200, required = false, pattern, trim = true } = {}) {
  if (v === undefined || v === null) v = '';
  if (typeof v !== 'string' && typeof v !== 'number') throw new HttpError(400, 'invalid_field', field, { field });
  let s = String(v);
  if (trim) s = s.trim();
  // strip control characters except newline/tab
  s = s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
  if (required && !s.length) throw new HttpError(400, 'required', field, { field });
  if (s.length && s.length < min) throw new HttpError(400, 'too_short', field, { field });
  if (s.length > max) throw new HttpError(400, 'too_long', field, { field });
  if (s.length && pattern && !pattern.test(s)) throw new HttpError(400, 'invalid_format', field, { field });
  return s;
}
export function int(v, { field, min = 0, max = 1e9, required = false, nullable = false } = {}) {
  if ((v === undefined || v === null || v === '') ) {
    if (nullable && !required) return null;
    if (required) throw new HttpError(400, 'required', field, { field });
    return null;
  }
  const n = typeof v === 'string' ? Number(v.trim()) : v;
  if (!Number.isInteger(n) || n < min || n > max) throw new HttpError(400, 'invalid_number', field, { field });
  return n;
}
export function num(v, { field, min = 0, max = 1e6, nullable = true } = {}) {
  if (v === undefined || v === null || v === '') { if (nullable) return null; throw new HttpError(400, 'required', field, { field }); }
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) throw new HttpError(400, 'invalid_number', field, { field });
  return Math.round(n * 10) / 10;
}
export const bool = v => v === true || v === 1 || v === '1' || v === 'true' || v === 'on';
export const PHONE = /^[5-9][0-9]{7}$/; // Mongolian 8-digit numbers
export const EMAIL = /^[^\s@<>"]{1,64}@[^\s@<>"]{1,180}\.[A-Za-z]{2,24}$/;
export const IDEMPOTENCY = /^[A-Za-z0-9_-]{16,80}$/;

// ---------- crypto ----------
export function b64url(bytes) {
  let s = ''; const b = new Uint8Array(bytes);
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function fromB64url(s) {
  s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '=';
  const bin = atob(s); const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
export const randomBytes = n => crypto.getRandomValues(new Uint8Array(n));
export const randomToken = (n = 32) => b64url(randomBytes(n));
export async function sha256hex(data) {
  const buf = await crypto.subtle.digest('SHA-256', typeof data === 'string' ? enc.encode(data) : data);
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}
export async function hmac(secret, message) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(message)));
}
export function safeEqual(a, b) {
  const x = typeof a === 'string' ? enc.encode(a) : a, y = typeof b === 'string' ? enc.encode(b) : b;
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i % (x.length || 1)] || 0) ^ (y[i % (y.length || 1)] || 0);
  return diff === 0 && x.length === y.length;
}

// Crockford base32 order references, e.g. BSS-7K2M-9QXD
const ALPHA = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export function orderReference() {
  const b = randomBytes(8); let s = '';
  for (let i = 0; i < 8; i++) s += ALPHA[b[i] & 31];
  return 'BSS-' + s.slice(0, 4) + '-' + s.slice(4);
}

export function requireSecret(env, name) {
  const v = env[name];
  if (!v || String(v).length < 32) throw new HttpError(503, 'server_not_configured', `${name} нууц тохиргоо дутуу`);
  return v;
}

export async function ipHash(env, request) {
  // Only Cloudflare's own header is trusted; clients cannot set it on the edge. X-Forwarded-For is spoofable and ignored.
  const ip = request.headers.get('CF-Connecting-IP') || 'local';
  const secret = env.TOKEN_SECRET || 'dev-only';
  return b64url((await hmac(secret, 'ip:' + ip)).slice(0, 12));
}

// Fixed-window rate limit stored in D1. Returns true when allowed.
export async function rateLimit(env, key, max, windowSec) {
  const now = Math.floor(Date.now() / 1000), start = now - (now % windowSec);
  const row = await env.DB.prepare(
    `INSERT INTO rate_limits (key, window_start, count) VALUES (?1, ?2, 1)
     ON CONFLICT(key) DO UPDATE SET count = CASE WHEN window_start = ?2 THEN count + 1 ELSE 1 END, window_start = ?2
     RETURNING count`).bind(key, start).first();
  return row.count <= max;
}
export async function enforceRate(env, key, max, windowSec) {
  if (!(await rateLimit(env, key, max, windowSec))) throw new HttpError(429, 'rate_limited', 'Хэт олон хүсэлт. Түр хүлээгээд дахин оролдоно уу.');
}

export function auditStmt(env, { adminId = null, action, entityType = '', entityId = '', details = {}, ip = null }) {
  return env.DB.prepare(`INSERT INTO audit_logs (admin_id, action, entity_type, entity_id, details, ip_hash) VALUES (?,?,?,?,?,?)`)
    .bind(adminId, action, entityType, String(entityId ?? ''), JSON.stringify(details).slice(0, 4000), ip);
}

export function sameOriginCheck(request, env) {
  const origin = request.headers.get('Origin');
  if (!origin) return; // non-browser clients; cookies are SameSite=Strict anyway
  const self = new URL(request.url).origin;
  const allowed = [self, ...String(env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean)];
  if (!allowed.includes(origin)) throw new HttpError(403, 'bad_origin');
}

// Detect real file type from magic bytes. Never trust the client-declared type.
export function sniffType(bytes) {
  const b = bytes;
  if (b.length >= 3 && b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) return { type: 'image/jpeg', ext: 'jpg' };
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4E && b[3] === 0x47 && b[4] === 0x0D && b[5] === 0x0A && b[6] === 0x1A && b[7] === 0x0A) return { type: 'image/png', ext: 'png' };
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return { type: 'image/webp', ext: 'webp' };
  if (b.length >= 5 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 && b[4] === 0x2D) return { type: 'application/pdf', ext: 'pdf' };
  return null;
}

export const csvCell = v => {
  let s = String(v ?? '');
  if (/^[\s]*[=+\-@\t\r|]/.test(s)) s = "'" + s; // spreadsheet formula injection guard
  return '"' + s.replace(/"/g, '""') + '"';
};
