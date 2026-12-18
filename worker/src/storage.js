// Receipt storage. With an R2 bucket bound as RECEIPTS, files go there; without it they go into D1 (table receipt_blobs).
// Keys that start with "d1:" are D1 rows. Nothing here is ever reachable without the admin receipt route.
export const D1_RECEIPT_MAX = 1024 * 1024;              // D1 rows are limited to 2 MB; stay well under it
export const receiptStore = env => (env.RECEIPTS ? 'r2' : 'd1');
export const mediaEnabled = env => !!env.MEDIA;

export function newReceiptKey(env, orderId, ext) {
  const k = `receipts/${orderId}/${crypto.randomUUID()}.${ext}`;
  return env.RECEIPTS ? k : 'd1:' + k;
}
export async function putReceipt(env, key, bytes, type, meta) {
  if (key.startsWith('d1:')) { await env.DB.prepare(`INSERT INTO receipt_blobs (key, bytes) VALUES (?, ?)`).bind(key, bytes).run(); return; }
  if (!env.RECEIPTS) throw new Error('receipt storage missing');
  await env.RECEIPTS.put(key, bytes, { httpMetadata: { contentType: type }, customMetadata: meta });
}
export async function getReceiptBody(env, key) {
  if (key.startsWith('d1:')) {
    const row = await env.DB.prepare(`SELECT bytes FROM receipt_blobs WHERE key = ?`).bind(key).first();
    return row ? new Uint8Array(row.bytes) : null;
  }
  if (!env.RECEIPTS) return null;
  const obj = await env.RECEIPTS.get(key);
  return obj ? obj.body : null;
}
export async function deleteReceiptBody(env, key) {
  if (key.startsWith('d1:')) { await env.DB.prepare(`DELETE FROM receipt_blobs WHERE key = ?`).bind(key).run(); return; }
  if (env.RECEIPTS) await env.RECEIPTS.delete(key);
}
