# BSS Stage F — security review, privacy and data retention

This is a self-review by the developer plus automated tests (`tests/api.test.mjs`). It is not an independent audit or
penetration test, and the system should not be described as "fully secure" or "certified".

## Controls in place

| Risk | Control | Tested |
|---|---|---|
| Unauthorized admin access | Server-side sessions; every `/api/admin/*` call checks session + permission. No public registration; owner created once with `SETUP_TOKEN` (endpoint returns 410 afterwards). | yes |
| Broken access control / roles | `owner` and `sales` permissions in `auth.js`; sales cannot touch bank, staff, settings, CSV, audit or activation; payment verification for sales only when the owner grants it. | yes |
| Brute force | Per-IP and per-username login rate limits (10 per 15 min) + account lockout after 5 failures for 15 min; generic error for wrong user/password. | yes |
| Password storage | PBKDF2-SHA256, 100,000 iterations, 16-byte random salt (Web Crypto). Minimum 12 characters, not containing the username. | partly (policy) |
| Session theft | Random 256-bit session id, only its SHA-256 stored; cookie `__Host-bss_admin` (`Secure; HttpOnly; SameSite=Strict; Path=/`); 12 h absolute, 120 min idle; logout and staff deactivation revoke sessions. | yes |
| CSRF | `SameSite=Strict` + per-session `X-CSRF-Token` header on every state-changing admin call + `Origin` check. | yes |
| IDOR / customer data leakage | Order pages need `reference` **and** an HMAC token (`TOKEN_SECRET`); the reference alone returns nothing. Admin orders are addressed by id but only behind auth. | yes |
| SQL injection | All queries use bound parameters (`.bind()`); dynamic column lists come only from server-side allow-lists. | by review |
| XSS | All dynamic text is HTML-escaped (`h()` in both scripts); strict CSP: `script-src 'self'`, no inline scripts, `object-src 'none'`, `frame-ancestors 'none'`. API responses carry `default-src 'none'`. | headers tested |
| Price / inventory manipulation | Server recomputes every price, fee and total from D1; client totals only used to detect changes (`409 price_changed`). Quantities bounded; `CHECK (reserved <= on_hand)` and guarded updates make overselling impossible. | yes (incl. race) |
| Duplicate orders / payments | `Idempotency-Key` with request hash for orders and payment submissions; double confirmation refused; stock committed once. | yes |
| Malicious uploads | Max size (configurable, default 8 MB receipts / 5 MB images), magic-byte check (JPEG, PNG, WebP, PDF), random storage keys, original filename never used as a path. Receipts are served only to authorised staff with `private, no-store`, `nosniff` and a sandboxing CSP. | yes |
| Public receipt exposure | Receipts live in D1 (table `receipt_blobs`, images only, 1 MB cap) or, if bound, a private R2 bucket; neither has a public URL; only `GET /api/admin/receipts/:id` with `receipts.view`. The public `/media/` route only serves `products/<id>/<uuid>.(webp|jpg|png)`. | yes |
| Unrestricted API use | D1-backed rate limits: orders (per IP, env), quotes, tracking, payment submissions (per IP and per order), setup, login. | partly |
| Banking details tampering | Bank change needs the owner's password, is audited, and pauses live ordering until reactivated. Each order stores a snapshot of the bank details shown to the customer. | yes |
| CSV formula injection | Cells starting with `= + - @ \|`, tab or CR (after optional spaces) are prefixed with `'`. | yes |
| Logging | No passwords, tokens, session ids, receipts or full bank numbers are written to logs or the audit log. | by review |
| Transport | HTTPS on Cloudflare; HSTS in `public/_headers`; `__Host-` cookie requires HTTPS (local dev uses a separate non-secure cookie name). | n/a locally |

## Known gaps / recommendations before launch

* Not independently audited. Consider a short external review before heavy traffic.
* Rate limits are best-effort (fixed window in D1). For stronger protection enable Cloudflare WAF rate limiting rules on
  `/api/orders`, `/api/admin/login` and `/api/orders/*/payments`.
* No two-factor login for staff yet. Use long unique passwords; consider Cloudflare Access in front of `/#admin` later
  (note: the admin console and API share the domain, so Access would have to protect `/api/admin/*`).
* PBKDF2 at 100k iterations may exceed the Workers Free CPU allowance on login; use Workers Paid in production.
* Email/SMS notifications are not connected to any provider; only the in-console notifications work.

## Privacy and data retention (owner decisions needed)

Personal data stored: customer name, phone, optional email, delivery address, optional note, payment submission details
(payer name/bank, amount, transfer note) and receipt files; staff usernames, display names, login IPs in the audit log.

* Purpose: delivering the order and verifying payment only. No analytics, no tracking pixels, no third-party scripts.
* Receipts: deleted automatically after the number of days set in the console (0 = keep until deleted by the owner).
  The owner should choose a period (for example 90 days after completion) and write it into the privacy policy.
* Orders: kept for accounting. The owner should decide how long, and whether old addresses/phones are anonymised after that.
* Backups (`wrangler d1 export`) contain personal data: store them encrypted, privately, and delete old ones.
* The privacy policy, returns policy and delivery policy texts are **empty on purpose**; the owner must write them
  (activation is blocked until privacy and returns are filled in).
