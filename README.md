# BSS — Best Selling Store · Stage F (production commerce)

The Stage E premium website (cinematic logo intro, gym-video hero, gothic BSS monogram, black / electric blue / white / gold identity)
turned into a real online store: **Cloudflare Workers + D1 (SQLite)**, no runtime dependencies. R2 is optional (receipts are kept in D1 by default).

* Storefront: `public/` (static, served by Workers Static Assets). `index.html`, `boot.js` (intro decision), `app.js` (store), `admin.js` (staff console at `/#admin`), `style.css`, `credits.html`.
* API + cron: `worker/src/` (plain ES modules).
* Database: `migrations/0001`–`0004` (schema, the three products, owner settings, receipts table). The Worker applies missing migrations by itself on the first request.
* Tests: `tests/api.test.mjs` (25 API tests against a real local Worker), `tests/e2e.mjs` (8 storefront/admin flows in a headless DOM).
* Docs: `docs/DEPLOY.md` (Cloudflare setup, secrets, migrations, rollback, backups, limits and costs), `docs/SECURITY.md`,
  `docs/QA-REPORT.md`, `docs/OWNER-GUIDE-MN.md` (Mongolian owner guide), `docs/CLOUDFLARE-SETUP-MN.md` (Mongolian iPhone setup, no R2). Stage E reports: `docs/stage-e/`.
* `archive/stage-e-demo/` — the removed demo catalogue and tools, kept for reference only (not deployed).
* `originals/` — original source images, kept for reference only (not deployed). `brand/` — logo sources.

## Run locally (no Cloudflare account needed)

```bash
npm install                    # wrangler + jsdom (dev only)
cp .dev.vars.example .dev.vars # then put two long random values in it
npx wrangler d1 migrations apply DB --local
npm run dev                    # http://localhost:8787  — staff console: http://localhost:8787/#admin
npm test                       # API tests (fresh throw-away local DB)
npm run test:e2e               # storefront + admin flows in jsdom (fresh throw-away local DB)
```

Generate a random value: `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`.

## Ground rules built into the code

* The server is the only source of prices, stock, orders and payments. The browser keeps only cart, favourites, links to its own orders and the intro flag.
* Real ordering is **off** until the owner fills in the activation checklist (bank, stock, delivery, policies, contact, specs, reservation time) and switches it on with their password. Deploying never switches it on.
* Bank transfer is the only payment method. A receipt upload never marks an order paid; staff confirm after checking the bank.
* No bank details, stock, reviews, nutrition data or policies are invented. Empty settings stay empty.

## Static hosting is not enough

Netlify (or any) drag-and-drop static hosting can show the pages but **cannot run the backend**: no orders, stock, receipts or admin.
Deploy the whole project to Cloudflare Workers as described in `docs/DEPLOY.md`.

Netlify order build (what the owner deploys today): orders are sent to Netlify Forms (form `bss-order`), the confirmation page
shows the order number, total and bank details, and staff verify payment by hand. No stock counting, receipts or admin.
Owner steps (enable form detection, email notifications): `docs/NETLIFY-ORDERS-MN.md`.

```
ORDERS=netlify bash scripts/build-static-preview.sh /tmp/site   # needs npm install (uses local wrangler for the catalogue)
node tests/netlify-orders.mjs /tmp/site                          # static server that accepts form POSTs, jsdom checkout
cd /tmp/site && zip -qr ../BSS-Netlify-Drop.zip .                # index.html at the zip root
```

Without `ORDERS` the build is look-only (ordering closed; check it with `node tests/static-preview.mjs`).
`ORDERS=dryrun` behaves like the Netlify build but sends nothing (used for private previews).
