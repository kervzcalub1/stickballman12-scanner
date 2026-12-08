// Captures the annotated screenshots for SOP-RECOUNT (docs/context/recount.md).
//
// It drives the REAL Recount screen on a phone-sized viewport and writes sop-recount/*.png.
// Each callout is a LOCATOR: its rectangle is read from the live page and the numbered box is
// drawn there, so a layout change moves the callout on the next capture (same rule as
// scripts/capture-sop-shots.mjs). A locator that no longer resolves is reported, not guessed.
//
// It WRITES (starts a count, counts pairs, closes it), so it only runs against a throwaway
// database it seeds itself — never the one in .env:
//   createdb sbm_recount_sop
//   DATABASE_URL=…/sbm_recount_sop npm run db:setup && DATABASE_URL=…/sbm_recount_sop npm run db:seed-manheim
//   DATABASE_URL=…/sbm_recount_sop npm run dev -- --port 5246 --strictPort      (in another shell)
//   DATABASE_URL=…/sbm_recount_sop SOP_PORT=5246 node scripts/capture-recount-sop.mjs
//   dropdb sbm_recount_sop
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { chromium } from '@playwright/test';
import { loadEnv } from '../e2e/helpers/auth.js';
import { signToken } from '../api/_lib/util.js';

loadEnv();
const DB = process.env.DATABASE_URL || '';
if (!/sbm_recount_sop$/.test(DB)) { console.error('Refusing to run: DATABASE_URL must be the throwaway sbm_recount_sop database.'); process.exit(1); }
const BASE = `http://localhost:${process.env.SOP_PORT || 5246}`;
const OUT = path.resolve('sop-recount');
fs.mkdirSync(OUT, { recursive: true });
const pool = new pg.Pool({ connectionString: DB });
const q = (t, v) => pool.query(t, v).then((r) => r.rows);

const IMG = 'https://image.goat.com/glow-4-5-25/750/attachments/product_template_pictures/images';
const SHOES = {
  bugs:  { name: "Air Jordan 8 Retro 'Bugs Bunny' 2025", sku: '305381-100', size: '8.5', upc: '198482698669', image: `${IMG}/113/702/159/original/1648822_00.png.png` },
  shark: { name: "ASICS Gel 1130 'White Shark Skin'", sku: '1201A256-116', size: '10', upc: '197298095686', image: `${IMG}/097/110/826/original/1336882_00.png.png` },
  af1:   { name: "Nike Men's Air Force 1 High '07 'White'", sku: '315121-115', size: '11', upc: '194500876026', image: `${IMG}/078/460/304/original/29271_00.png.png` },
  kayano:{ name: "ASICS Gel Kayano 14 'White Graphite Grey'", sku: '1203A537-110', size: '9', upc: '197298798273', image: `${IMG}/110/285/778/original/1203A537_110.png.png` },
  chrome:{ name: "Air Jordan 8 Retro 'Chrome' 2026", sku: '305381-007', size: '12', upc: '198965021212', image: `${IMG}/119/520/461/original/305381_20007.png.png` },
  nyc:   { name: "ASICS Gel NYC 'White Midnight'", sku: '1203A383-118', size: '10', upc: '199023277206', image: `${IMG}/117/510/538/original/1203A383_20118.png.png` },
};
const VIN = { bugs: 'SBM-261104-004211', shark: 'SBM-261112-005032', af1: 'SBM-261020-003100', kayano: 'SBM-261201-006400', chrome: 'SBM-261015-002987', nyc: 'SBM-261118-005561' };
const NEW1 = 'SBM-R-014201'; const NEW2 = 'SBM-R-014202';

async function seed() {
  await q(`TRUNCATE recount_scans, recount_not_found, recounts RESTART IDENTITY CASCADE`);
  await q(`DELETE FROM items`); await q(`DELETE FROM batches`); await q(`DELETE FROM deleted_items`); await q(`DELETE FROM vin_stock`);
  const [{ id: b }] = await q(`INSERT INTO batches (kind, supplier_name, status, created_by, committed_at, date_received) VALUES ('receiving','Demo supplier','committed','demo', now(), current_date - 20) RETURNING id`);
  const mk = (k, status) => q(
    `INSERT INTO items (vin, batch_id, name, sku, size, upc, image_url, status, with_box, source, created_by, created_at, cost)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,true,'manual','demo', now() - interval '20 days', 80)`,
    [VIN[k], b, SHOES[k].name, SHOES[k].sku, SHOES[k].size, SHOES[k].upc, SHOES[k].image, status]);
  await mk('bugs', 'needs_shelf'); await mk('shark', 'needs_shelf'); await mk('nyc', 'needs_shelf');
  await mk('af1', 'shipped'); await mk('chrome', 'shipped'); await mk('kayano', 'sold');
  // A warehouse worth of pairs nobody has scanned yet, so the numbers read like a real day.
  await q(`INSERT INTO items (vin, batch_id, name, sku, size, upc, status, with_box, source, created_by, created_at, cost)
           SELECT 'SBM-2610' || lpad((g % 28 + 1)::text, 2, '0') || '-' || lpad((100000 + g)::text, 6, '0'), $1, 'Demo pair ' || g, 'DEMO-' || (g % 400), ((g % 14) + 6)::text,
                  NULL, 'needs_shelf', true, 'manual', 'demo', now() - interval '30 days', CASE WHEN g % 3 = 0 THEN NULL ELSE 60 + g % 90 END
             FROM generate_series(1, 4180) g`, [b]);
  await q(`INSERT INTO vin_stock (vin, status, printed_by) VALUES ($1,'available','demo'), ($2,'available','demo')`, [NEW1, NEW2]);
  const [shelf] = await q(`SELECT code, label FROM locations WHERE code = 'MNH-WH-A2-04' OR active ORDER BY (code = 'MNH-WH-A2-04') DESC, id LIMIT 1`);
  const [shelf2] = await q(`SELECT code, label FROM locations WHERE active AND code <> $1 ORDER BY id LIMIT 1`, [shelf.code]);
  return { shelf, shelf2 };
}

const EMMA = { uid: 'demo-emma', username: 'emma', name: 'Emma', role: 'warehouse' };
const SAV = { uid: 'demo-sav', username: 'savannah', name: 'Savannah', role: 'warehouse' };
const ALEX = { uid: 'admin', username: 'admin', name: 'Alex', role: 'admin' };
const hdr = (u) => ({ authorization: `Bearer ${signToken(u)}`, 'content-type': 'application/json' });
const post = async (u, url, body) => { const r = await fetch(BASE + url, { method: 'POST', headers: hdr(u), body: JSON.stringify(body) }); const j = await r.json(); if (!r.ok) throw new Error(`${url}: ${j.error}`); return j; };

async function open(browser, user, url, viewport = { width: 390, height: 844 }) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2, isMobile: viewport.width < 600, hasTouch: viewport.width < 600 });
  const page = await ctx.newPage();
  await page.addInitScript(([t, u]) => { sessionStorage.setItem('sb_session_token', t); sessionStorage.setItem('sb_user', u); },
    [signToken(user), JSON.stringify({ username: user.username, name: user.name, role: user.role })]);
  await page.goto(BASE + url);
  // The app-wide floating buttons (advisor, on-screen keypad) sit over the bottom corners of
  // the viewport; in a full-page picture they would land on top of the thing being shown.
  await page.addStyleTag({ content: `${FLOATING} { display: none !important; }` });
  return page;
}
const scan = async (page, code) => { const f = page.getByLabel('Scan or type a code'); await f.fill(code); await f.press('Enter'); };

const FLOATING = '.keypad-fab, .advisor-fab, .advisor-launcher';
const WIDE = { width: 760, height: 900 };
const missed = [];
// Draw numbered boxes over the given locators, take the picture, remove them.
async function shot(page, name, marks = [], { clip = null, until = null } = {}) {
  await page.evaluate(() => document.fonts?.ready);
  // Not `networkidle`: the live-updates stream never goes idle. Wait for the pictures instead.
  await page.waitForFunction(() => [...document.images].every((i) => i.complete), null, { timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(350);
  const rects = [];
  for (const [n, loc, side] of marks) {
    const l = typeof loc === 'string' ? page.locator(loc).first() : loc.first();
    const box = await l.boundingBox().catch(() => null);
    if (!box) { missed.push(`${name} #${n}`); continue; }
    rects.push({ n, side: side || 'left', ...box });
  }
  await page.evaluate((rs) => {
    const root = document.createElement('div');
    root.id = 'sop-marks';
    root.style.cssText = 'position:absolute;left:0;top:0;width:0;height:0;z-index:99999;pointer-events:none;';
    for (const r of rs) {
      const x = r.x + window.scrollX - 4; const y = r.y + window.scrollY - 4;
      const b = document.createElement('div');
      b.style.cssText = `position:absolute;left:${x}px;top:${y}px;width:${r.width + 8}px;height:${r.height + 8}px;border:3px solid #ff3b5c;border-radius:10px;box-shadow:0 0 0 2px rgba(255,255,255,.9);`;
      const t = document.createElement('div');
      const tx = r.side === 'right' ? x + r.width + 8 - 15 : x - 13;
      t.textContent = r.n;
      t.style.cssText = `position:absolute;left:${Math.max(2, tx)}px;top:${Math.max(2, y - 13)}px;width:28px;height:28px;border-radius:50%;background:#ff3b5c;color:#fff;font:700 16px/28px -apple-system,Helvetica,Arial,sans-serif;text-align:center;box-shadow:0 0 0 2px #fff;`;
      root.append(b, t);
    }
    document.body.append(root);
  }, rects);
  // The page from its tabs down: the top bar and the clock teach nothing and cost a third of the picture.
  if (!clip) {
    clip = await page.evaluate(() => {
      const top = document.querySelector('.rcn');
      const y = top ? Math.max(0, top.getBoundingClientRect().top + window.scrollY - 2) : 0;
      const last = [...document.querySelectorAll('.rcn > *')].pop();
      const bottom = last ? last.getBoundingClientRect().bottom + window.scrollY + 14 : document.documentElement.scrollHeight;
      return { x: 0, y, width: document.documentElement.clientWidth, height: Math.max(120, bottom - y) };
    });
    // `until`: stop the picture under this element (the rest of the page is not the lesson).
    const end = until ? await (typeof until === 'string' ? page.locator(until).first() : until.first()).boundingBox().catch(() => null) : null;
    if (end) clip.height = Math.max(120, end.y + (await page.evaluate(() => window.scrollY)) + end.height + 14 - clip.y);
  }
  await page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: true, clip });
  await page.evaluate(() => document.getElementById('sop-marks')?.remove());
  console.log('  ✓', name);
}

const browser = await chromium.launch();
try {
  const { shelf, shelf2 } = await seed();
  console.log('shelf', shelf.code);

  // 0 — before the count is started
  let page = await open(browser, EMMA, '/recount');
  await page.locator('.rcn-closed').waitFor();
  await shot(page, '00-not-started', [[1, '.rcn-closed']]);
  await page.context().close();

  // Admin starts it
  page = await open(browser, ALEX, '/recount?tab=close', WIDE);
  await page.getByLabel('Start a count').waitFor();
  await shot(page, '20-admin-start', [[1, page.getByLabel('Start a count').locator('input')], [2, page.getByRole('button', { name: 'Start the count' })]]);
  await page.getByRole('button', { name: 'Start the count' }).click();
  await page.getByLabel('Close the count').waitFor();
  await page.context().close();

  // Somebody else has been counting on another shelf (so "By person" has two people).
  await post(SAV, '/api/recount/scan', { action: 'box', vin: VIN.nyc, upc: SHOES.nyc.upc, locationCode: shelf2.code });

  // 1 — Home card
  page = await open(browser, EMMA, '/');
  const card = page.locator('.home-card', { has: page.locator('.home-card-title', { hasText: /^Recount$/ }) }).first();
  await card.scrollIntoViewIfNeeded();
  const cb = await card.boundingBox();
  const sy = await page.evaluate(() => window.scrollY);
  await shot(page, '01-home', [[1, card]], { clip: { x: 0, y: Math.max(0, cb.y + sy - 150), width: 390, height: 430 } });
  await page.context().close();

  // 2 — scan the shelf
  page = await open(browser, EMMA, '/recount');
  await page.getByLabel('Scan or type a code').waitFor();
  await shot(page, '02-scan-shelf', [[1, '.rcn-step'], [2, page.getByLabel('Scan or type a code')], [3, page.getByRole('button', { name: /Camera/ }), 'right']]);
  await scan(page, shelf.code);
  await page.locator('.rcn-shelf-name').waitFor();
  await shot(page, '03-shelf-set', [[1, '.rcn-shelf-name'], [2, '.rcn-step'], [3, page.getByRole('button', { name: 'Next shelf' }), 'right']]);

  // 3 — the sticker
  await page.waitForTimeout(1300);
  await scan(page, VIN.bugs);
  const check = page.getByLabel('Check this pair');
  await check.waitFor();
  await shot(page, '04-sticker', [[1, check.locator('.rcn-shoe-text')], [2, check.locator('.rcn-size'), 'right'], [3, '.rcn-step--on'], [4, check.locator('.rcn-actions')]]);

  // 4 — the box: counted
  await scan(page, SHOES.bugs.upc);
  await page.locator('.rcn-flash--ok').waitFor();
  await shot(page, '05-counted', [[1, '.rcn-flash--ok'], [2, '.rcn-shelf'], [3, page.getByLabel('My last scans')]]);

  // 5 — already counted
  await page.waitForTimeout(1300);
  await scan(page, VIN.bugs);
  await page.getByLabel('Already counted').waitFor();
  await shot(page, '09-already', [[1, page.getByLabel('Already counted').locator('.rcn-note')], [2, page.getByLabel('Already counted').locator('.rcn-actions')]]);
  await page.getByRole('button', { name: /scanned twice/i }).click();

  // 6 — sticker and box are different
  await scan(page, VIN.shark);
  await page.getByLabel('Check this pair').waitFor();
  await scan(page, SHOES.af1.upc);
  const differ = page.getByLabel('Sticker and box are different');
  await differ.waitFor();
  await shot(page, '06-differ', [[1, differ.locator('.rcn-shoe').nth(0)], [2, differ.locator('.rcn-shoe').nth(1)], [3, differ.getByRole('button', { name: /The box is right/ })], [4, differ.getByRole('button', { name: /The sticker is right/ })]]);
  await differ.getByRole('button', { name: /The box is right/ }).click();
  const fresh = page.getByLabel('New sticker');
  await fresh.locator('.rcn-todo').waitFor();
  await shot(page, '07-new-sticker', [[1, fresh.locator('.rcn-shoe')], [2, fresh.locator('.rcn-todo')], [3, page.getByLabel('Scan or type a code')]]);
  await scan(page, NEW1);
  await page.locator('.rcn-flash--ok').waitFor();
  await shot(page, '08-new-counted', [[1, '.rcn-flash--ok']], { until: '.rcn-scan' });

  // 7 — a pair with no sticker: the box first
  await page.waitForTimeout(1300);
  await scan(page, SHOES.chrome.upc);
  await fresh.locator('.rcn-todo').waitFor();
  await shot(page, '10-no-sticker', [[1, fresh.locator('.rcn-pair-head')], [2, fresh.locator('.rcn-size'), 'right'], [3, fresh.locator('.rcn-sizes')], [4, fresh.locator('.rcn-todo')]]);
  await scan(page, NEW2);
  await page.locator('.rcn-flash--ok').waitFor();

  // 8 — a sold pair
  await scan(page, VIN.kayano);
  await page.locator('.rcn-flash--err').waitFor();
  await shot(page, '11-sold', [[1, '.rcn-flash--err']], { until: '.rcn-scan' });

  // 9 — progress
  await page.context().close();
  page = await open(browser, ALEX, '/recount?tab=progress', WIDE);
  await page.locator('.rcn-tiles').waitFor();
  await shot(page, '12-progress', [[1, page.locator('.rcn-tile').nth(0)], [2, page.locator('.rcn-tile').nth(1), 'right'], [3, page.getByLabel('By person')], [4, page.getByLabel('Lists')]]);
  await page.context().close();

  // 10 — admin: close, and the result
  page = await open(browser, ALEX, '/recount?tab=close', WIDE);
  const close = page.getByLabel('Close the count');
  await close.waitFor();
  await page.getByPlaceholder('CLOSE').fill('CLOSE');
  await shot(page, '21-admin-close', [[1, close.locator('.rcn-tile').nth(1)], [2, close.getByRole('button', { name: /Download the not-scanned list/ })], [3, page.getByPlaceholder('CLOSE')], [4, close.getByRole('button', { name: /Close the count — take/ })]]);
  await close.getByRole('button', { name: /Close the count — take/ }).click();
  const result = page.getByLabel('Result');
  await result.waitFor();
  await shot(page, '22-admin-result', [[1, result.locator('.rcn-tiles')], [2, result.getByRole('button', { name: /Download the not-found list/ })], [3, result.getByRole('button', { name: 'Undo the close' })]]);
  await page.context().close();
} finally {
  await browser.close();
  await pool.end();
}
if (missed.length) console.log('Callouts that did not resolve:', missed.join(', '));
