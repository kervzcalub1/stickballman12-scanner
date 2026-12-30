// Playwright E2E config. Smoke-tests the real app (Vite dev server + /api +
// Postgres) in headless Chromium. Auth uses a minted session token (see
// e2e/helpers/auth.js) so tests don't depend on per-user passwords.
import { defineConfig, devices } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

// Load .env into the TEST process so env-gated specs see the same config the dev
// server does (e.g. ADMIN_PASSWORD for the real-login smoke test, R2_* for the
// photo paths). Same hand-rolled parser as scripts/db-setup.mjs — no dotenv dep.
// Existing process env (e.g. CI secrets) always wins.
const envPath = path.join(process.cwd(), '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split('\n')) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (!m) continue;
    let v = m[2];
    if (v.startsWith('"') && v.endsWith('"')) v = v.slice(1, -1);
    if (process.env[m[1]] === undefined) process.env[m[1]] = v;
  }
}
// KicksCrew: one live seller account. The blank key further down only reaches the server
// Playwright STARTS; a spec that imports the client runs in THIS process, which has just
// loaded .env. Blank it here too, so no code in the suite can sign a request.
process.env.CREWSUPPLY_API_KEY = '';
process.env.CREWSUPPLY_API_SECRET = '';
process.env.KC_SEND = '';
// "Today's prices" on a pair's card (api/payout/today.js) asks Alias and StockX the moment a
// card is opened. Dozens of specs open cards, on a machine whose .env holds real keys — so
// the suite switches the live asking off (the 12-hour cache still answers) and the specs
// that are ABOUT it stub the route or call todayQuotes() with a fake market.
process.env.PAYOUT_TODAY_LIVE = 'off';

// The receipt-ingest key (docs/context/receipts.md): CI has no .env, so the suite brings
// its own. Set here, in the runner's env, so the test server AND the specs read the same one.
if (!process.env.RECEIPT_INGEST_KEY) process.env.RECEIPT_INGEST_KEY = 'e2e-receipt-ingest-key';

// Fixed port so baseURL is deterministic (strictPort makes Vite fail rather than
// drift to another port). Override with E2E_PORT if 5189 is taken.
const PORT = Number(process.env.E2E_PORT) || 5189;
const BASE_URL = `http://localhost:${PORT}`;

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,        // shared dev server + DB — keep runs serial & predictable
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  timeout: 30_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL: BASE_URL,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
  ],
  // Auto-start the dev server for the run (reuse a running one locally).
  webServer: {
    command: `npm run dev -- --port ${PORT} --strictPort`,
    url: BASE_URL,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
    // The suite must not be able to reach a live third-party account.
    //
    // 17TRACK registration happens at PO creation (po/create, label-add, label-update),
    // and `po-edit.spec.js` builds tracking numbers like `EDIT${Date.now()}` — so every
    // local run REGISTERED half a dozen invented numbers against the real 17TRACK
    // account. They burn quota, they sit in the dashboard forever as "Not found · Other
    // issues", and they outlive the test: teardown deletes the po_boxes rows, but the
    // registration is account-wide and permanent. 55 of them had accumulated.
    //
    // CI never had the key, so this only ever bit runs on a developer machine, where the
    // dev server loads .env. Blanking it here is enough because vite.config's devApi only
    // fills a var that is `undefined` — an empty string is already "set", so .env cannot
    // put the real key back, and `trackingConfigured()` reads false.
    //
    // CAVEAT: `reuseExistingServer` means a server YOU started (with real .env) is used
    // as-is. Don't hand-start one on this port and then run the suite against it.
    //
    // MAKE_WEBHOOK_URL goes the same way, and for a closer version of the same story: a
    // buyer's add POSTs a Telegram approval card, so every local run put cards in front
    // of the desk for pairs nobody is buying — and teardown then deleted the request, so
    // tapping one answered "that buying request does not exist". Blanked here rather than
    // guarded in the code on APP_ENV, because that guard cannot tell this suite from a
    // developer's own `npm run dev` and silently swallowed a real person's cards for half
    // an hour. TELEGRAM_*: cards now go to Telegram directly (api/_lib/telegram.js), so
    // the Bot API itself is replaced with a local fake — see below.
    // MAKE_RECEIPT_PARSER_URL: the receipt-by-number lookup searches REAL ordering
    // mailboxes and spends Make operations on every call.
    //
    // E2E_NO_RATE_LIMIT: the per-(ip, route) limiter is 30/min, and this suite is ~660
    // tests from one address in eight minutes. It was silently eating commits — hence
    // the `test.skip(status === 429)` lines dotted through qa-targeted and smoke — and
    // which specs it ate depended on how the 60s windows lined up with the run, so an
    // unrelated PR could go red just for adding a test file. It is refused under
    // NODE_ENV=production (api/_lib/util.js), and the server logs a line when it is off.
    env: {
      TRACKING_API_KEY: '', MAKE_WEBHOOK_URL: '', MAKE_RECEIPT_PARSER_URL: '', MAKE_ORDER_EMAILS_URL: '', E2E_NO_RATE_LIMIT: '1',
      // Dev and prod share ONE StockX account: the suite must never send a price change.
      STOCKX_REPRICE_WORKER: 'off',
      // Recount reads a box from the live catalogues first (Nike, StockX). The specs' barcodes are
      // made up and seeded as our own pairs, so the test server keeps the own-stock-first order;
      // the catalogue order is tested on its own in e2e/recount-help.spec.js.
      RECOUNT_BOX_ORDER: 'stock',
      // Order ledger: Scan Out ties a pair to its order against rows the specs make themselves
      // (only while a spec has set the ledger's start). The intake (Shopify) and the platform read
      // (Alias / StockX) stay off: no spec may read a live order.
      ORDER_LEDGER_MATCH: 'on', ORDER_LEDGER_PLATFORM: 'off',
      // The GOAT-only cross-check reads the live Alias order list: never from a spec (also refuses "Check now").
      LEDGER_GOAT_CHECK: 'off',
      // KicksCrew: one live seller account — the suite must never be able to create a listing.
      CREWSUPPLY_API_KEY: '', KC_SYNC_WORKER: 'off', KC_SEND: '',
      // eBay Sync writes to the real eBay + Shopify when its switches are live.
      EBAY_SYNC_WORKER: 'off',
      // Nor may it ever write an order to the real Shopify store.
      SHEIN_ORDERS_CLIENT_ID: '', SHEIN_ORDERS_CLIENT_SECRET: '',
      RECEIPT_INGEST_KEY: process.env.RECEIPT_INGEST_KEY,
      // "Check mailboxes" starts a FAKE Make on localhost (e2e/receipts-check.spec.js listens
      // there) — the suite must never start the real sweep scenario.
      RECEIPT_SWEEP_HOOK_URL: 'http://127.0.0.1:5197/hook',
      // Telegram is pointed at a FAKE Bot API on localhost (e2e/buy-cart.spec.js starts it
      // for the tests that read it) with a fake token — so the real bot's token is never
      // used by this server, and nothing can reach the real group whether or not the fake
      // is listening (a send to a closed port just fails, and a failed send is swallowed).
      TELEGRAM_BOT_TOKEN: 'e2e-fake-token', TELEGRAM_CHAT_ID: '-100777',
      TELEGRAM_API_BASE: 'http://127.0.0.1:5198', TELEGRAM_WEBHOOK_SECRET: 'e2e-telegram-secret',
      TELEGRAM_DEV_FORWARD_URL: '',
      // Alerts batch "pairs decided" / "boxes shipped" for 60 s in real life; the suite
      // can't wait a minute per test.
      ALERT_BATCH_MS: '1500',
      // The alerts spec plays 17TRACK at the tracking webhook. No sheet forwarding from tests.
      TRACKING_WEBHOOK_SECRET: 'e2e-tracking-secret', GOOGLE_SHEETS_TRACKING_URL: '',
      // Order cancellations read photos with a model: the suite points the reader at a FAKE
      // on localhost (e2e/cancellations.spec.js) and keeps the pictures in the database, so
      // a run never spends OpenAI money or writes into the real R2 bucket.
      CANCEL_AI: 'on', CANCEL_AI_URL: 'http://127.0.0.1:5196/v1/chat/completions', CANCEL_PHOTOS_IN_DB: '1',
      // One reply per batch of photos waits this long after the last read (4 s in real life);
      // shorter here so the suite doesn't sit in it. The restart sweep never runs under Vite.
      CANCEL_BATCH_QUIET_MS: '1500', CANCEL_REPLY_WORKER: 'off',
      // Receipt reading (buying requests + store orders) the same way: a fake on localhost,
      // so no test can spend OpenAI money on a receipt (api/_lib/receipt-ai.js).
      RECEIPT_AI_URL: 'http://127.0.0.1:5195/v1/chat/completions',
      // Lost Package Tracker Phase 2: FedEx + EasyPost both go to a FAKE courier on localhost
      // (e2e/lost-packages.spec.js), with fake keys — EasyPost bills per tracker created, so no
      // run may ever reach the real one. Its "unknown" re-polls are 100× faster here.
      EASYPOST_API_KEY: 'e2e-easypost', FEDEX_CLIENT_ID: 'e2e-fedex', FEDEX_CLIENT_SECRET: 'e2e-fedex-secret',
      FEDEX_API_BASE: 'http://127.0.0.1:5193/fedex', EASYPOST_API_BASE: 'http://127.0.0.1:5193/easypost',
      // Count Existing Stock → Check against Shopify: the live Shopify read is replaced by a
      // FAKE on localhost (e2e/existing-stock-shopify.spec.js), so no run asks the real store.
      // The gap between shoes is 500 ms in real life.
      EXISTING_CHECK_SHOPIFY_URL: 'http://127.0.0.1:5192/shopify', EXISTING_CHECK_GAP_MS: '40',
      LOSTPKG_POLL_SCALE: '0.01',
      TELEGRAM_CANCEL_CHAT_ID: '-100555',
      // SHEIN: every call from the test server goes to a FAKE SHEIN on localhost
      // (e2e/shein-listings.spec.js starts it; it refuses any write path), so no run can reach
      // SHEIN's real API whatever the database says about a connection.
      SHEIN_API_HOST: 'http://127.0.0.1:5194',
    },
  },
});
