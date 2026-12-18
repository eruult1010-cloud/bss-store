// Administrator authentication: PBKDF2-SHA256 password hashing (Web Crypto), server-side sessions,
// HttpOnly/Secure/SameSite=Strict cookies, CSRF tokens, lockout and rate limiting.
import { HttpError, b64url, fromB64url, randomBytes, randomToken, sha256hex, safeEqual, readJson, json, str, enforceRate,
  ipHash, auditStmt, sameOriginCheck, requireSecret, addHours, nowIso } from './util.js';

const enc = new TextEncoder();
export const PBKDF2_ITERATIONS = 100000; // Cloudflare Workers' maximum supported PBKDF2 iteration count
const SESSION_HOURS = 12, IDLE_MINUTES = 120, MAX_FAILED = 5, LOCK_MINUTES = 15;

export const PERMISSIONS = {
  owner: ['orders.view', 'orders.manage', 'orders.cancel_paid', 'orders.export', 'payments.verify', 'receipts.view', 'receipts.delete',
    'inventory.view', 'inventory.manage', 'products.view', 'products.manage', 'settings.view', 'settings.manage', 'bank.manage',
    'staff.manage', 'audit.view', 'ordering.activate'],
  sales: ['orders.view', 'orders.manage', 'inventory.view', 'products.view'],
};
export function permissionsFor(user) {
  const p = new Set(PERMISSIONS[user.role] || []);
  if (user.role === 'sales' && user.can_verify_payments) { p.add('payments.verify'); p.add('receipts.view'); }
  return p;
}

export async function hashPassword(password, saltB64, iterations = PBKDF2_ITERATIONS) {
  const salt = saltB64 ? fromB64url(saltB64) : randomBytes(16);
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
  return { hash: b64url(bits), salt: b64url(salt), iterations };
}

export function validatePassword(pw, username = '') {
  if (typeof pw !== 'string' || pw.length < 12 || pw.length > 200) throw new HttpError(400, 'weak_password', 'Нууц үг дор хаяж 12 тэмдэгт байна.');
  if (username && pw.toLowerCase().includes(username.toLowerCase())) throw new HttpError(400, 'weak_password', 'Нууц үгэнд нэвтрэх нэрийг бүү ашигла.');
  if (new Set(pw).size < 6) throw new HttpError(400, 'weak_password', 'Илүү олон төрлийн тэмдэгт ашиглана уу.');
  return pw;
}

const USERNAME = /^[a-zA-Z0-9._-]{3,40}$/;
const cookieName = url => (url.protocol === 'https:' ? '__Host-bss_admin' : 'bss_admin_dev');

function sessionCookie(url, token, maxAge) {
  const secure = url.protocol === 'https:';
  return `${cookieName(url)}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
}

function readCookie(request, name) {
  const raw = request.headers.get('Cookie') || '';
  for (const part of raw.split(';')) { const [k, ...v] = part.trim().split('='); if (k === name) return v.join('='); }
  return null;
}

async function createSession(env, request, user) {
  const token = randomToken(32), csrf = randomToken(24), id = await sha256hex(token);
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO admin_sessions (id, admin_id, csrf_token, ip_hash, user_agent, expires_at) VALUES (?,?,?,?,?,?)`)
      .bind(id, user.id, csrf, await ipHash(env, request), (request.headers.get('User-Agent') || '').slice(0, 200), addHours(SESSION_HOURS)),
    env.DB.prepare(`UPDATE admin_users SET failed_attempts = 0, locked_until = NULL, last_login_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`).bind(user.id),
  ]);
  return { token, csrf };
}

// Returns the logged-in admin or throws 401. Enforces CSRF for state-changing methods.
export async function requireAdmin(env, request) {
  const url = new URL(request.url);
  const token = readCookie(request, cookieName(url));
  if (!token || token.length > 100) throw new HttpError(401, 'unauthenticated');
  const id = await sha256hex(token);
  const row = await env.DB.prepare(`SELECT s.id AS sid, s.csrf_token, s.expires_at, s.last_seen_at, s.revoked_at, u.id, u.username, u.display_name, u.active,
      u.can_verify_payments, r.code AS role
      FROM admin_sessions s JOIN admin_users u ON u.id = s.admin_id JOIN admin_roles r ON r.id = u.role_id WHERE s.id = ?`).bind(id).first();
  const now = Date.now();
  if (!row || row.revoked_at || !row.active || Date.parse(row.expires_at) < now || Date.parse(row.last_seen_at) + IDLE_MINUTES * 60e3 < now)
    throw new HttpError(401, 'unauthenticated', 'Нэвтрэх хугацаа дууссан. Дахин нэвтэрнэ үү.');
  if (!['GET', 'HEAD'].includes(request.method)) {
    sameOriginCheck(request, env);
    const sent = request.headers.get('X-CSRF-Token') || '';
    if (!safeEqual(sent, row.csrf_token)) throw new HttpError(403, 'csrf', 'Хамгаалалтын токен буруу. Хуудсаа шинэчилнэ үү.');
  }
  if (now - Date.parse(row.last_seen_at) > 60e3)
    await env.DB.prepare(`UPDATE admin_sessions SET last_seen_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`).bind(id).run();
  const user = { id: row.id, username: row.username, display_name: row.display_name, role: row.role, can_verify_payments: !!row.can_verify_payments, sid: row.sid, csrf: row.csrf_token };
  user.perms = permissionsFor(user);
  return user;
}

export function requirePerm(user, perm) {
  if (!user.perms.has(perm)) throw new HttpError(403, 'forbidden', 'Энэ үйлдлийг хийх эрх байхгүй.');
}

export async function verifyPassword(env, userId, password) {
  const u = await env.DB.prepare(`SELECT password_hash, password_salt, password_iterations FROM admin_users WHERE id = ?`).bind(userId).first();
  if (!u || typeof password !== 'string') return false;
  const h = await hashPassword(password, u.password_salt, u.password_iterations);
  return safeEqual(h.hash, u.password_hash);
}

export async function login(env, request) {
  sameOriginCheck(request, env);
  const ip = await ipHash(env, request);
  await enforceRate(env, 'login-ip:' + ip, 10, 900);
  const body = await readJson(request, 4096);
  const username = str(body.username, { field: 'username', required: true, max: 40 });
  const password = typeof body.password === 'string' ? body.password.slice(0, 200) : '';
  await enforceRate(env, 'login-user:' + username.toLowerCase(), 10, 900);
  const u = await env.DB.prepare(`SELECT u.*, r.code AS role FROM admin_users u JOIN admin_roles r ON r.id = u.role_id WHERE u.username = ?`).bind(username).first();
  // Always spend the same hashing time, even for unknown users.
  const h = await hashPassword(password || 'x', u?.password_salt || 'AAAAAAAAAAAAAAAAAAAAAA', u?.password_iterations || PBKDF2_ITERATIONS);
  const generic = new HttpError(401, 'invalid_credentials', 'Нэвтрэх нэр эсвэл нууц үг буруу.');
  if (!u || !u.active) throw generic;
  if (u.locked_until && Date.parse(u.locked_until) > Date.now()) throw new HttpError(429, 'locked', 'Олон удаа буруу оролдсон тул түр түгжигдлээ. 15 минутын дараа дахин оролдоно уу.');
  if (!safeEqual(h.hash, u.password_hash)) {
    const failed = u.failed_attempts + 1;
    await env.DB.batch([
      env.DB.prepare(`UPDATE admin_users SET failed_attempts = ?, locked_until = ? WHERE id = ?`)
        .bind(failed >= MAX_FAILED ? 0 : failed, failed >= MAX_FAILED ? new Date(Date.now() + LOCK_MINUTES * 60e3).toISOString() : null, u.id),
      auditStmt(env, { adminId: u.id, action: failed >= MAX_FAILED ? 'auth.locked' : 'auth.failed', entityType: 'admin', entityId: u.id, ip }),
    ]);
    throw generic;
  }
  const s = await createSession(env, request, u);
  await auditStmt(env, { adminId: u.id, action: 'auth.login', entityType: 'admin', entityId: u.id, ip }).run();
  return json({ ok: true, csrf: s.csrf, user: { username: u.username, display_name: u.display_name, role: u.role } }, 200,
    { 'Set-Cookie': sessionCookie(new URL(request.url), s.token, SESSION_HOURS * 3600) });
}

export async function logout(env, request) {
  const url = new URL(request.url);
  let user = null;
  try { user = await requireAdmin(env, request); } catch { /* clear cookie anyway */ }
  if (user) await env.DB.batch([
    env.DB.prepare(`UPDATE admin_sessions SET revoked_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`).bind(user.sid),
    auditStmt(env, { adminId: user.id, action: 'auth.logout', entityType: 'admin', entityId: user.id }),
  ]);
  return json({ ok: true }, 200, { 'Set-Cookie': sessionCookie(url, '', 0) });
}

// One-time owner provisioning. Requires the SETUP_TOKEN secret and only works while no owner exists.
export async function setupOwner(env, request) {
  sameOriginCheck(request, env);
  const ip = await ipHash(env, request);
  await enforceRate(env, 'setup:' + ip, 5, 3600);
  const exists = await env.DB.prepare(`SELECT COUNT(*) AS n FROM admin_users u JOIN admin_roles r ON r.id = u.role_id WHERE r.code = 'owner'`).first();
  if (exists.n > 0) throw new HttpError(410, 'setup_closed', 'Эзний бүртгэл аль хэдийн үүссэн байна.');
  const expected = requireSecret(env, 'SETUP_TOKEN');
  const body = await readJson(request, 4096);
  if (!safeEqual(String(body.setup_token || ''), expected)) {
    await auditStmt(env, { action: 'setup.failed', ip }).run();
    throw new HttpError(403, 'invalid_setup_token', 'Тохиргооны түлхүүр буруу.');
  }
  const username = str(body.username, { field: 'username', required: true, pattern: USERNAME, max: 40 });
  const display = str(body.display_name || username, { field: 'display_name', required: true, max: 80 });
  validatePassword(body.password, username);
  const h = await hashPassword(body.password);
  const res = await env.DB.batch([
    env.DB.prepare(`INSERT INTO admin_users (username, display_name, password_hash, password_salt, password_iterations, role_id, can_verify_payments)
      SELECT ?1, ?2, ?3, ?4, ?5, 1, 1 WHERE NOT EXISTS (SELECT 1 FROM admin_users WHERE role_id = 1)`).bind(username, display, h.hash, h.salt, h.iterations),
    auditStmt(env, { action: 'setup.owner_created', entityType: 'admin', entityId: username, ip }),
  ]);
  if (!res[0].meta.changes) throw new HttpError(410, 'setup_closed');
  return json({ ok: true }, 201);
}

export async function setupStatus(env) {
  const exists = await env.DB.prepare(`SELECT COUNT(*) AS n FROM admin_users WHERE role_id = 1`).first();
  return json({ owner_exists: exists.n > 0, setup_token_configured: !!(env.SETUP_TOKEN && String(env.SETUP_TOKEN).length >= 32) });
}

export async function changeOwnPassword(env, request, user) {
  const body = await readJson(request, 4096);
  if (!(await verifyPassword(env, user.id, body.current_password))) throw new HttpError(403, 'invalid_password', 'Одоогийн нууц үг буруу.');
  validatePassword(body.new_password, user.username);
  const h = await hashPassword(body.new_password);
  await env.DB.batch([
    env.DB.prepare(`UPDATE admin_users SET password_hash = ?, password_salt = ?, password_iterations = ?, password_changed_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`)
      .bind(h.hash, h.salt, h.iterations, user.id),
    env.DB.prepare(`UPDATE admin_sessions SET revoked_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE admin_id = ? AND id != ? AND revoked_at IS NULL`).bind(user.id, user.sid),
    auditStmt(env, { adminId: user.id, action: 'auth.password_changed', entityType: 'admin', entityId: user.id }),
  ]);
  return json({ ok: true });
}

export { USERNAME, nowIso };
