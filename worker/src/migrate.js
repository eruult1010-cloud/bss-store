// Applies the files in /migrations on first use, so an owner who sets up from a phone never has to paste SQL.
// Bookkeeping uses the same d1_migrations table as `wrangler d1 migrations apply`, so both ways stay in step.
// Each migration file runs as one D1 batch, which D1 executes as a single transaction.
import m0001 from '../../migrations/0001_init.sql';
import m0002 from '../../migrations/0002_seed_catalog.sql';
import m0003 from '../../migrations/0003_owner_settings.sql';
import m0004 from '../../migrations/0004_receipts_in_d1.sql';
import m0005 from '../../migrations/0005_price_list_2026_12.sql';
import m0006 from '../../migrations/0006_coming_soon.sql';
import m0007 from '../../migrations/0007_belts_in_stock.sql';
import m0008 from '../../migrations/0008_belts_online.sql';

export const MIGRATIONS = [
  ['0001_init.sql', m0001], ['0002_seed_catalog.sql', m0002], ['0003_owner_settings.sql', m0003], ['0004_receipts_in_d1.sql', m0004],
  ['0005_price_list_2026_12.sql', m0005],
  ['0006_coming_soon.sql', m0006],
  ['0007_belts_in_stock.sql', m0007],
  ['0008_belts_online.sql', m0008],
];

// Split a SQL file into statements: honours '...' strings ('' escapes), "..." identifiers, -- and /* */ comments.
export function splitSql(sql) {
  const out = []; let cur = ''; let i = 0;
  while (i < sql.length) {
    const c = sql[i], n = sql[i + 1];
    if (c === '-' && n === '-') { const e = sql.indexOf('\n', i); i = e < 0 ? sql.length : e + 1; cur += '\n'; continue; }
    if (c === '/' && n === '*') { const e = sql.indexOf('*/', i + 2); i = e < 0 ? sql.length : e + 2; cur += ' '; continue; }
    if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < sql.length) { if (sql[j] === c) { if (sql[j + 1] === c) { j += 2; continue; } break; } j++; }
      cur += sql.slice(i, j + 1); i = j + 1; continue;
    }
    if (c === ';') { if (cur.trim()) out.push(cur.trim()); cur = ''; i++; continue; }
    cur += c; i++;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

let done = false, running = null;
export function ensureMigrated(env) {
  if (done) return Promise.resolve();
  if (!running) running = apply(env).then(() => { done = true; }).finally(() => { running = null; });
  return running;
}

async function apply(env) {
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL)`).run();
  const { results } = await env.DB.prepare(`SELECT name FROM d1_migrations`).all();
  const have = new Set(results.map(r => r.name));
  for (const [name, sql] of MIGRATIONS) {
    if (have.has(name)) continue;
    const stmts = splitSql(sql).map(s => env.DB.prepare(s));
    stmts.push(env.DB.prepare(`INSERT INTO d1_migrations (name) VALUES (?)`).bind(name));
    try { await env.DB.batch(stmts); }
    catch (e) {
      // Another request may have applied it at the same moment; the transaction then rolled back here. Re-check before failing.
      const row = await env.DB.prepare(`SELECT 1 AS ok FROM d1_migrations WHERE name = ?`).bind(name).first();
      if (!row) { console.error('Migration failed', name, e?.message); throw e; }
    }
  }
}
