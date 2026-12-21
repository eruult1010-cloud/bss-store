// Settings storage, launch checklist and the live-ordering gate.
import { HttpError } from './util.js';

export const DEFAULTS = {
  contact: { phone: '89998781', instagram: 'best_sellingstore_', email: '', confirmed: false },
  bank: { bank_name: '', account_holder: '', account_number: '', instructions: '' },
  homepage: { kicker: 'BEST SELLING STORE', title: 'BUILT FOR THE', line: 'NEXT LEVEL.', subtitle: 'Өөрийнхөө дараагийн түвшинд хүр.', promo: '', soldout_note: 'Удахгүй ирнэ' },
  policies: { privacy: '', returns: '', delivery: '' },
  pickup: { enabled: false, details: '' },
  ordering: { live: false, reservation_hours: 24, reservation_confirmed: false, max_qty_per_item: 10, receipt_max_mb: 8, receipt_retention_days: 0, activated_at: null, activated_by: null },
  launch: { media_rights_confirmed: false },
};

export async function getSettings(env, keys = Object.keys(DEFAULTS)) {
  const { results } = await env.DB.prepare(`SELECT key, value FROM settings WHERE key IN (${keys.map(() => '?').join(',')})`).bind(...keys).all();
  const out = {};
  for (const k of keys) out[k] = { ...DEFAULTS[k] };
  for (const r of results) { try { out[r.key] = { ...DEFAULTS[r.key], ...JSON.parse(r.value) }; } catch { /* keep defaults */ } }
  return out;
}

export function settingStmt(env, key, value, adminId) {
  return env.DB.prepare(`INSERT INTO settings (key, value, updated_by, updated_at) VALUES (?1, ?2, ?3, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
    .bind(key, JSON.stringify(value), adminId ?? null);
}

const looksDemo = s => !s || /x{3,}|демо|demo|жишээ|test/i.test(s);

// Every required item must be ok before the owner can activate live ordering,
// and order creation re-checks the whole list on every request.
export async function launchChecklist(env, settings) {
  const s = settings || await getSettings(env);
  const [variants, zones, owners] = await Promise.all([
    env.DB.prepare(`SELECT v.sku, v.spec_status, v.availability_mode, p.name, i.confirmed
      FROM product_variants v JOIN products p ON p.id = v.product_id LEFT JOIN inventory i ON i.variant_id = v.id
      WHERE p.status = 'active' AND v.active = 1`).all(),
    env.DB.prepare(`SELECT COUNT(*) AS n FROM delivery_zones WHERE active = 1`).first(),
    env.DB.prepare(`SELECT COUNT(*) AS n FROM admin_users u JOIN admin_roles r ON r.id = u.role_id WHERE r.code = 'owner' AND u.active = 1`).first(),
  ]);
  const vs = variants.results;
  // A variant joins online sales only once its stock is counted (or it is a pre-order) and its specs are confirmed (see availabilityOf).
  // Until then it is shown and sold by phone, and it does not close online ordering for the products that are ready.
  const sellable = vs.filter(v => v.availability_mode !== 'stock' || v.confirmed === 1);
  const pending = vs.filter(v => !sellable.includes(v) || v.spec_status !== 'owner_confirmed');
  const digits = String(s.bank.account_number || '').replace(/\D/g, '');
  const items = [
    { key: 'bank_name', label: 'Албан ёсны банкны нэр', ok: !looksDemo(s.bank.bank_name) && s.bank.bank_name.trim().length >= 2 },
    { key: 'account_number', label: 'Албан дансны дугаар', ok: digits.length >= 6 && !looksDemo(s.bank.account_number) },
    { key: 'account_holder', label: 'Данс эзэмшигчийн нэр', ok: !looksDemo(s.bank.account_holder) && s.bank.account_holder.trim().length >= 2 },
    { key: 'stock', label: 'Онлайнаар зарах барааны бодит үлдэгдэл баталгаажсан', ok: sellable.length > 0,
      detail: vs.filter(v => v.availability_mode === 'stock' && v.confirmed !== 1).map(v => v.name).join(', ') },
    { key: 'delivery_fees', label: 'Хүргэлтийн бүс ба үнэ (эсвэл өөрөө авах)', ok: zones.n > 0 || !!s.pickup.enabled },
    { key: 'delivery_policy', label: 'Хүргэлт / өөрөө авах журам', ok: s.policies.delivery.trim().length >= 10 },
    { key: 'admin', label: 'Эзний админ эрх', ok: owners.n > 0 },
    { key: 'contact', label: 'Албан ёсны холбоо барих утас баталгаажсан', ok: !!s.contact.confirmed && /^[5-9][0-9]{7}$/.test(s.contact.phone || '') },
    { key: 'privacy', label: 'Нууцлалын бодлого', ok: s.policies.privacy.trim().length >= 30 },
    { key: 'returns', label: 'Буцаалт ба цуцлалтын журам', ok: s.policies.returns.trim().length >= 30 },
    { key: 'specs', label: 'Онлайнаар зарах барааны үзүүлэлтийг бодит савлагаагаар баталсан', ok: sellable.some(v => v.spec_status === 'owner_confirmed'),
      detail: vs.filter(v => v.spec_status !== 'owner_confirmed').map(v => v.name).join(', ') },
    { key: 'reservation', label: 'Төлбөр хүлээх хугацаа (нөөц барих хугацаа) батлагдсан', ok: !!s.ordering.reservation_confirmed },
  ];
  const advisory = [
    { key: 'phone_only', label: 'Зөвхөн утсаар зарагдаж буй бараа (онлайнаар зарахын тулд үлдэгдлийг оруулж, үзүүлэлтийг батална)', ok: pending.length === 0,
      detail: [...new Set(pending.map(v => v.name))].join(', ') },
    { key: 'media', label: 'Зураг, видеоны арилжааны ашиглалтын эрх', ok: !!s.launch.media_rights_confirmed },
    { key: 'notifications', label: 'Имэйл/SMS мэдэгдэл (заавал биш, одоогоор зөвхөн админ самбарт)', ok: !!env.NOTIFY_WEBHOOK_URL },
  ];
  const ready = items.every(i => i.ok);
  return { ready, live: !!s.ordering.live && ready, items, advisory };
}

export async function assertOrderingOpen(env, settings) {
  const c = await launchChecklist(env, settings);
  if (!c.live) throw new HttpError(403, 'ordering_closed', 'Онлайн захиалга одоогоор идэвхгүй байна.');
  return c;
}

export function publicSettings(s, checklist) {
  return {
    contact: { phone: s.contact.phone, instagram: s.contact.instagram, email: s.contact.email || '' },
    homepage: s.homepage,
    policies: s.policies,
    pickup: { enabled: !!s.pickup.enabled, details: s.pickup.details },
    ordering: {
      open: checklist.live,
      max_qty_per_item: s.ordering.max_qty_per_item,
      reservation_hours: s.ordering.reservation_hours,
      receipt_max_mb: s.ordering.receipt_max_mb,
    },
  };
}
