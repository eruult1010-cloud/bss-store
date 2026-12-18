# BSS Stage F — deployment, configuration, rollback, backups

Nothing in this package is deployed. Nothing is public until the owner deploys it. Real ordering stays off until the owner
activates it inside the staff console. Keep **three separate environments**: local development (your computer, local
simulators), **staging** (private test URL, test data only) and **production** (real customers). They never share a database
or a secret.

## 1. What runs where

| Piece | Cloudflare product | Name (staging / production) |
|---|---|---|
| Website files (`public/`) + API (`worker/src/`) + cron every 15 min | Worker with Static Assets | `bss-store-staging` / `bss-store` |
| Orders, stock, products, staff, settings, audit log, **payment receipts** | D1 database (binding `DB`) | `bss-staging` / `bss-production` |
| Product photos | Static files in `public/assets/` (change them in GitHub) | — |

**No R2 is needed.** R2 asks for a payment method even on its free tier, so this build runs without it:

* Payment receipts are stored in D1 (table `receipt_blobs`), images only (JPG, PNG, WebP), at most 1 MB each. The customer's
  browser shrinks a large phone photo before sending. The owner still checks every payment against the bank statement using
  the order code; nothing is ever marked paid automatically.
* Photo upload in the staff console is switched off. Product photos are the files in `public/assets/`.
* Optional: if you later create R2 buckets and add `[[env.production.r2_buckets]]` bindings named `RECEIPTS` (private
  receipts, PDF allowed, larger files) and `MEDIA` (console photo upload), the code uses them automatically.

**The database sets itself up.** On the first request (and at every cron run) the Worker applies any migration from
`migrations/` that is not yet recorded in the `d1_migrations` table, in order (0001 → 0004). This is needed because the token
that Workers Builds uses cannot run `wrangler d1 migrations apply`. It uses the same `d1_migrations` table as wrangler, so the
two methods can be mixed. Manual fallback: paste the four files, in order, into *D1 → database → Console*.

Secrets (never in files or ZIPs): `TOKEN_SECRET` (signs private order links; 48+ random bytes), `SETUP_TOKEN` (one-time owner
setup; 32+ characters). Optional: `NOTIFY_WEBHOOK_URL`, `NOTIFY_WEBHOOK_SECRET`, `ALLOWED_ORIGINS`.
Plain variables are in `wrangler.toml`: `ENVIRONMENT`, `ORDER_RATE_PER_HOUR` (orders per IP per hour).

## 2. Browser-only setup (Cloudflare dashboard + GitHub web)

A step-by-step Mongolian version for a phone-only setup is in `docs/CLOUDFLARE-SETUP-MN.md`.

1. **Cloudflare account**: sign up at dash.cloudflare.com (free plan is enough to start).
2. **D1**: *Storage & Databases → D1 SQL Database → Create*, name `bss-production` (and `bss-staging` if you want a test copy).
   Open the database; its **Database ID** is on the overview page. Copy it.
3. **Code in GitHub**: create a **private** repository and put the contents of `BSS-Stage-F-Cloudflare-Deploy.zip` in it
   (the folder `BSS-Stage-F` holds the files; the repository root must contain `wrangler.toml`). In the GitHub web editor open
   `wrangler.toml` and replace `REPLACE_WITH_PRODUCTION_D1_DATABASE_ID` with the ID from step 2.
4. **Worker**: *Workers & Pages → Create → Import a repository*, pick the repository and name the Worker exactly
   `bss-store` (it must match `name` under `[env.production]` in `wrangler.toml`).
   * Build command: *(leave empty)*
   * Deploy command: `npx wrangler deploy --env production`
5. **Secrets**: *Workers & Pages → bss-store → Settings → Variables and Secrets → Add*, type **Secret**:
   `TOKEN_SECRET` = 64 random characters, `SETUP_TOKEN` = another 32+ random characters. Then redeploy
   (*Deployments → … → Retry/Redeploy*, or any new commit).
6. **Open the site**: `https://bss-store.<your-subdomain>.workers.dev`. The first visit creates the tables.
7. **Owner account**: open `/#admin`. With no owner yet it shows *Анхны эзэмшигч үүсгэх*: enter the `SETUP_TOKEN`, a username
   and a password of 12+ characters. This works **once**; afterwards the endpoint answers 410. Staff accounts are created by
   the owner in *Ажилтан*.
8. **Stock and activation**: enter real stock per product, check *Тохиргоо* (bank, delivery, contacts), then turn ordering on
   from the activation checklist (see the owner guide). Place one small test order yourself and cancel it.
9. **Staging (optional)**: the same with `bss-staging`, Worker name `bss-store-staging`, deploy command
   `npx wrangler deploy --env staging`. Never copy staging data into production.
10. **Own domain (later)**: *Settings → Domains & Routes → Add custom domain*. Production has `workers_dev = true` so it works
    on the workers.dev address until then.

## 3. Command-line alternative

```bash
npm install
npx wrangler login
npx wrangler d1 create bss-staging            # copy database_id into wrangler.toml [env.staging]
npx wrangler secret put TOKEN_SECRET --env staging
npx wrangler secret put SETUP_TOKEN  --env staging
npm run db:migrate:staging        # optional: the Worker also migrates itself
npm run deploy:staging
```
Production: the same with `--env production` / `npm run db:migrate:production` / `npm run deploy:production`.

## 4. Updating, rollback, backups

* **New code**: push to GitHub (Workers Builds redeploys) or `npm run deploy:production`. Schema changes are always new numbered
  files in `migrations/`; never edit an applied migration.
* **Code rollback**: *Workers & Pages → bss-store → Deployments → Rollback* to the previous version (database is not touched).
* **Database point-in-time restore** (D1 Time Travel, 30 days on Workers Paid, 7 days on Free at the time of writing):
  `npx wrangler d1 time-travel info bss-production` and
  `npx wrangler d1 time-travel restore bss-production --timestamp=<ISO time>`. Restoring rewinds **all** tables, so export first.
* **Backups**: `npx wrangler d1 export bss-production --remote --output=bss-YYYY-MM-DD.sql` (weekly, and before every migration).
  Keep exports encrypted and private: they contain customer names, phones and addresses. The console's CSV export
  (*Захиалга → CSV*) is a convenient business record but not a full backup.
* **Receipts** are stored in D1 (or in a private R2 bucket if you bind `RECEIPTS`). Retention is set in the console
  (*Тохиргоо → Захиалга*, receipt retention days; 0 = keep). The cron deletes older receipt files and keeps the record that a
  receipt existed. Receipts in D1 are included in `wrangler d1 export` backups, so keep those exports private.

## 5. Limits and costs (check Cloudflare's pricing pages; figures change)

* **Workers Free**: 100,000 requests/day, 10 ms CPU per request. Static asset requests are free and do not count toward the
  Worker limit. Password hashing (PBKDF2, 100k iterations) runs only on login and may need more CPU than the free tier
  guarantees on busy days; **Workers Paid (USD 5/month)** removes that risk and raises all limits. Recommended for production.
* **D1 Free**: 5 GB storage, 5 million rows read/day, 100,000 rows written/day. A store of this size stays far below this.
* **R2**: not used. Receipts (max 1 MB each) live in D1; a few thousand receipts stay well inside the 5 GB D1 free storage.
* **Cron**: one trigger every 15 minutes (expires unpaid reservations, applies receipt retention, prunes old sessions and
  rate-limit rows, sends optional webhooks).
* No other paid service is required. Email/SMS are not wired to any provider (see SECURITY.md).

## 6. Hosting notes

* Netlify / any drag-and-drop static hosting shows the pages but **cannot run the backend**. Use Cloudflare Workers.
* The site and API share one origin, so cookies stay `SameSite=Strict` and no CORS is needed. If you ever split the frontend
  onto another origin, set `ALLOWED_ORIGINS` and review the cookie/CSRF settings first.
* `public/_headers` sets CSP, HSTS, frame and referrer policies for the pages; API responses set their own headers.
