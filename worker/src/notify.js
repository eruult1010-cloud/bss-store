// Optional outbound notifications (outbox pattern).
// The admin dashboard is the built-in notification channel and needs no provider.
// If NOTIFY_WEBHOOK_URL is configured, a small JSON event (no customer personal data) is queued in the same
// database transaction as the order and delivered afterwards with retries. A failing provider can never lose
// or duplicate an order. Email/SMS providers can be added in sendOne() once a real provider is chosen and tested.

export function queueNotification(env, kind, reference) {
  if (!env.NOTIFY_WEBHOOK_URL) return [];
  return [env.DB.prepare(`INSERT INTO notifications (kind, channel, order_id) SELECT ?1, 'webhook', id FROM orders WHERE reference = ?2`).bind(kind, reference)];
}

async function sendOne(env, n) {
  const order = await env.DB.prepare(`SELECT reference, total_mnt, status FROM orders WHERE id = ?`).bind(n.order_id).first();
  const res = await fetch(env.NOTIFY_WEBHOOK_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(env.NOTIFY_WEBHOOK_SECRET ? { 'X-BSS-Signature': env.NOTIFY_WEBHOOK_SECRET } : {}) },
    body: JSON.stringify({ event: n.kind, reference: order?.reference, total_mnt: order?.total_mnt, status: order?.status, at: n.created_at }),
  });
  if (!res.ok) throw new Error('HTTP ' + res.status);
}

export async function dispatchPending(env, limit = 20) {
  if (!env.NOTIFY_WEBHOOK_URL) {
    await env.DB.prepare(`UPDATE notifications SET status = 'skipped' WHERE status = 'pending'`).run();
    return 0;
  }
  const { results } = await env.DB.prepare(`SELECT * FROM notifications WHERE status = 'pending' AND attempts < 6 ORDER BY id LIMIT ?`).bind(limit).all();
  let sent = 0;
  for (const n of results) {
    // claim the row first so parallel dispatchers do not double-send
    const claim = await env.DB.prepare(`UPDATE notifications SET attempts = attempts + 1 WHERE id = ? AND attempts = ? AND status = 'pending'`).bind(n.id, n.attempts).run();
    if (!claim.meta.changes) continue;
    try {
      await sendOne(env, n);
      await env.DB.prepare(`UPDATE notifications SET status = 'sent', sent_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), last_error = NULL WHERE id = ?`).bind(n.id).run();
      sent++;
    } catch (e) {
      await env.DB.prepare(`UPDATE notifications SET status = CASE WHEN attempts >= 6 THEN 'failed' ELSE 'pending' END, last_error = ? WHERE id = ?`)
        .bind(String(e?.message || e).slice(0, 300), n.id).run();
    }
  }
  return sent;
}
