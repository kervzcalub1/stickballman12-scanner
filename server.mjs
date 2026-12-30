// Production-style server (not Vercel). Serves the built SPA from dist/ and
// mounts every api/**/*.js serverless-style handler at its path — the same
// (req, res) contract the Vite dev middleware uses, so handlers run unchanged
// here and (later) on any real host.
//
//   npm run build && npm start      # or: npm run serve
//
// Env comes from the process (a real host) or a local .env file.
// This system runs on US Eastern, everywhere. The DB filters by it
// (`AT TIME ZONE 'America/New_York'`), the UI prints it with a literal "EST", and the
// warehouse day is an EST day — so the process is pinned to it rather than inheriting
// the host's zone (Railway is UTC; the PH team's own machines are Asia/Manila, which is
// where a server-side `new Date()` silently drifts a day). Node re-reads this on
// assignment, so it applies to every Date built from here on; the same line is in
// vite.config.js because in dev the API handlers run inside Vite's process.
process.env.TZ = process.env.TZ || 'America/New_York';

import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import express from 'express';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Load .env into process.env (only keys not already set by the host).
const envPath = path.join(__dirname, '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split('\n')) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (!m) continue;
    let v = m[2];
    if (v.startsWith('"') && v.endsWith('"')) v = v.slice(1, -1);
    if (process.env[m[1]] === undefined) process.env[m[1]] = v;
  }
}

const apiDir = path.join(__dirname, 'api');
const distDir = path.join(__dirname, 'dist');

const app = express();
app.disable('x-powered-by');

// Origin (scheme + host, no path) of the public R2 bucket the SOP tutorials stream from.
// Derived from the same env var the uploader writes into videos.json, so the CSP can never
// drift from where the videos actually live. Empty/unset simply omits it.
const r2MediaOrigin = (() => {
  try { return new URL(process.env.R2_PUBLIC_BASE_URL).origin; } catch { return ''; }
})();

// Security headers on every response (the Express host replaces Vercel's
// vercel.json headers). CSP allows: same-origin everything; images over https;
// blob workers + https fetch for the lazy Tesseract OCR fallback; camera for
// barcode scanning. HSTS only bites over HTTPS (harmless on plain http).
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
  res.setHeader('Strict-Transport-Security', 'max-age=63072000; includeSubDomains');
  res.setHeader('Content-Security-Policy', [
    "default-src 'self'",
    "img-src 'self' https: data: blob:",
    "script-src 'self' blob:",
    "worker-src 'self' blob:",
    "style-src 'self' 'unsafe-inline'",
    "connect-src 'self' https:",
    // SOP tutorials stream from the R2 public bucket, so media must allow that origin —
    // without it the <video> is blocked by CSP, SopVideo's onError guard fires, and the
    // player renders NOTHING, which is indistinguishable from "no video was ever added".
    // Scoped to the configured host rather than a blanket `https:` (which is what img-src
    // uses) because media is the one thing here that comes from exactly one known origin.
    `media-src 'self' blob:${r2MediaOrigin ? ` ${r2MediaOrigin}` : ''}`,
    // Label printing builds the PDF in the browser and prints it from a hidden
    // `blob:` iframe (lib/labelPdf.js). `frame-src` falls back to `default-src`
    // when unset, so without this the frame is blocked, `.print()` throws a
    // SecurityError, and the Print button silently does NOTHING on desktop —
    // which reads as "stuck on the preview". `frame-ancestors 'none'` still
    // stops anyone embedding US; this only governs what WE embed.
    "frame-src 'self' blob:",
    "object-src 'none'", "base-uri 'self'", "frame-ancestors 'none'",
  ].join('; '));
  next();
});

// `rawBody` is kept for webhooks that sign the exact bytes (Shopify's HMAC — api/shopify/webhook.js).
// A Shopify products/update body (100 variants + a long description) can pass 256 KB — that route alone
// takes up to 4 MB; the HMAC is still checked over these exact raw bytes (security review L4).
app.use('/api/shopify/webhook', express.json({ limit: '4mb', verify: (req, _res, buf) => { req.rawBody = Buffer.from(buf); } }));
app.use(express.json({ limit: '256kb', verify: (req, _res, buf) => { if (req.originalUrl?.startsWith('/api/shopify/webhook')) req.rawBody = Buffer.from(buf); } })); // handlers also fall back to raw-stream parsing

// Resolve a request path to an api handler file, guarding against traversal so a
// crafted path can never escape the api/ directory.
function resolveHandler(reqPath) {
  // Trailing dots too: SHEIN's console has our webhook URL saved as ".../api/shein/callback."
  const route = reqPath.replace(/[/.]+$/, '').replace(/^\/api\//, '');
  if (!/^[A-Za-z0-9/_-]+$/.test(route)) return null;
  const file = path.join(apiDir, `${route}.js`);
  if (!file.startsWith(apiDir + path.sep)) return null;
  return fs.existsSync(file) ? file : null;
}

// RegExp route (Express 5 dropped bare "*" string wildcards).
app.all(/^\/api\//, async (req, res) => {
  const file = resolveHandler(req.path);
  if (!file) return res.status(404).json({ ok: false, error: 'Not found.' });
  try {
    const mod = await import(pathToFileURL(file).href);
    if (typeof mod.default !== 'function') return res.status(404).json({ ok: false, error: 'Not found.' });
    req.url = req.originalUrl; // handlers read query off req.url
    await mod.default(req, res);
  } catch (err) {
    console.error(`[api] ${req.path}:`, err);
    if (!res.headersSent) res.status(500).json({ ok: false, error: 'Server error.' });
  }
});

// A visible mark on any deployment that is NOT production.
//
// Injected into the HTML here rather than baked in at build time, so the SAME build can
// be promoted between environments and so the mark is present BEFORE anybody signs in —
// which is the moment somebody most needs to know whether the request they are about to
// approve spends real money. Unset (production) changes nothing at all.
//
// Read once: dist/ does not change while the process is alive.
const ENV_LABEL = String(process.env.ENV_LABEL || '').trim().slice(0, 24)
  .replace(/[^A-Za-z0-9 _.\-]/g, '');
let appShellHtml = null;
function appShell() {
  if (appShellHtml) return appShellHtml;
  let html = fs.readFileSync(path.join(distDir, 'index.html'), 'utf8');
  if (ENV_LABEL) html = html.replace('</head>', `<meta name="sb-env" content="${ENV_LABEL}"></head>`);
  appShellHtml = html;
  return appShellHtml;
}

// Static SPA + history fallback (final middleware serves index.html).
// The shell is served by US, never by express.static, so the ENV_LABEL stamp cannot be
// bypassed: `index: false` stops static answering `/` with the raw file, and the explicit
// route below covers somebody typing `/index.html`. A banner with a URL that skips it is
// not a banner.
app.get(['/index.html'], (req, res) => res.type('html').send(appShell()));
app.use(express.static(distDir, { index: false }));
// A build asset that no longer exists must 404 — NOT get handed the HTML shell.
// Vite's lazy chunks are content-hashed and every deploy renames them, so a tab
// left open across a deploy imports a filename we no longer have. Falling back
// to index.html answered that import with `200 text/html`, and the browser
// rejected it as "'text/html' is not a valid JavaScript MIME type" — an error
// about MIME types that is really an error about a stale tab, reported from the
// warehouse as "labels won't print". A 404 says what actually happened, and the
// client turns it into a "reload the page" prompt (src/lib/labelPdf.js).
// Only /assets/ is treated this way: app ROUTES have no extension and must keep
// falling through to index.html for client-side routing to work.
app.use('/assets', (req, res) => res.status(404).type('text/plain').send('Not found'));
app.use((req, res) => res.type('html').send(appShell()));

// --- Server start: HTTPS when TLS certs are provided, else plain HTTP --------
// Set TLS_CERT + TLS_KEY (paths to PEM files; optional TLS_CA for the chain) to
// terminate TLS in Node. When set, the app is served over HTTPS on HTTPS_PORT
// (default 443) and a tiny HTTP listener on PORT (default 80) 301-redirects all
// traffic to HTTPS. When unset — e.g. TLS is handled by a reverse proxy
// (Caddy/nginx/Cloudflare) or in local dev — the app runs over plain HTTP on
// PORT (default 3000), exactly as before. HSTS is already sent on every
// response, so it takes effect as soon as the app is reached over HTTPS.
const certPath = process.env.TLS_CERT;
const keyPath = process.env.TLS_KEY;

if (certPath && keyPath) {
  let creds;
  try {
    creds = {
      cert: fs.readFileSync(certPath),
      key: fs.readFileSync(keyPath),
      ...(process.env.TLS_CA ? { ca: fs.readFileSync(process.env.TLS_CA) } : {}),
    };
  } catch (e) {
    console.error(`[tls] Could not read TLS_CERT/TLS_KEY: ${e.message}`);
    process.exit(1);
  }
  const httpsPort = Number(process.env.HTTPS_PORT) || 443;
  const httpPort = Number(process.env.PORT) || 80;

  https.createServer(creds, app).listen(httpsPort, () =>
    console.log(`Stickballman12 listening on https://localhost:${httpsPort}`));

  // Redirect every plain-HTTP request to HTTPS (preserve host + path).
  http.createServer((req, res) => {
    const host = (req.headers.host || '').replace(/:\d+$/, '');
    const suffix = httpsPort === 443 ? '' : `:${httpsPort}`;
    res.writeHead(301, { Location: `https://${host}${suffix}${req.url}` });
    res.end();
  }).listen(httpPort, () => console.log(`HTTP→HTTPS redirect on :${httpPort}`));
} else {
  const port = Number(process.env.PORT) || 3000;
  app.listen(port, () => console.log(`Stickballman12 listening on http://localhost:${port}`));
}

// Pre-sell Listings watcher — StockX operations + Alias/StockX sales. Opt-in per
// environment (PRESELL_WATCH=on): dev and prod share the marketplace accounts, and only
// one of them may act on a sale (docs/context/presell-listings.md).
import('./api/_lib/presell-worker.js')
  .then((m) => m.startPresellWorker())
  .catch((e) => console.error('[presell-worker] failed to start:', e.message));

// Waitlist — "back from the waitlist" alerts + the daily CSV (docs/context/waitlist.md).
// Production only by default: dev and prod share one Telegram bot.
import('./api/_lib/waitlist-worker.js')
  .then((m) => m.startWaitlistWorker())
  .catch((e) => console.error('[waitlist-worker] failed to start:', e.message));

// Stadium Goods daily check — the Excel file of Stadium Goods orders that share a shoe + size
// with other platforms (docs/context/sg-daily.md). Production only by default.
import('./api/_lib/sg-daily.js')
  .then((m) => m.startSgDailyWorker())
  .catch((e) => console.error('[sg-daily-worker] failed to start:', e.message));

// Restock — which good sellers are low or sold out, and the Telegram group that is told
// (docs/context/restock.md). Production only by default.
import('./api/_lib/restock.js')
  .then((m) => m.startRestockWorker())
  .catch((e) => console.error('[restock-worker] failed to start:', e.message));

// Inbound issues — the daily oversight summary (docs/context/inbound-issues.md).
// Production only by default: dev and prod share one Telegram bot.
// Online tracking registration + the morning "these haven't moved in a week" alert.
import('./api/_lib/tracking-delay-worker.js')
  .then((m) => m.startTrackingDelayWorker())
  .catch((e) => console.error('[tracking-delay-worker] failed to start:', e.message));

// Undelivered Tracking — the daily 00:00 EST re-check of stalled numbers with 17TRACK
// (docs/context/undelivered.md). Production only by default: it sends delivery alerts.
import('./api/_lib/tracking-recheck-worker.js')
  .then((m) => m.startTrackingRecheckWorker())
  .catch((e) => console.error('[tracking-recheck-worker] failed to start:', e.message));

import('./api/_lib/inbound-issues-worker.js')
  .then((m) => m.startInboundIssuesWorker())
  .catch((e) => console.error('[inbound-issues-worker] failed to start:', e.message));

// Payout at receiving: every newly received pair gets the day's Alias + StockX prices
// attached, in the background (docs/context/inbound-payout.md).
import('./api/_lib/payout-snapshot-worker.js')
  .then((m) => m.startPayoutSnapshotWorker())
  .catch((e) => console.error('[payout-snapshot-worker] failed to start:', e.message));

// The Shopify order index — the marketplace's own order number for every recent Shopify order,
// which is how the cancellations bot confirms a photographed number and learns its platform
// (docs/context/cancellations.md). Read-only on Shopify. Production only by default.
import('./api/_lib/shopify-order-index.js')
  .then((m) => m.startShopifyOrderIndexWorker())
  // …and, for Stadium Goods, the number under each order's packing-slip barcode, read from the
  // slip itself — what ties a photographed slip to its Shopify order (api/_lib/sg-slips.js).
  .then(() => import('./api/_lib/sg-slips.js')).then((m) => m.startSgSlipsWorker())
  .catch((e) => console.error('[shopify-order-index] failed to start:', e.message));

// Shopify orders in real time — makes sure the orders/create + orders/updated webhooks exist, so
// both stored order copies above are saved the moment an order changes (docs/context/shopify.md).
// On wherever a timed order sync is on (production by default); SHOPIFY_ORDERS_HOOK=on|off overrides.
import('./api/_lib/shopify-orders-hook.js')
  .then((m) => m.startShopifyOrdersHook())
  .catch((e) => console.error('[shopify-orders-hook] failed to start:', e.message));

// Order ledger — Shopify orders recorded as reservations, one unit per pair: a durable queue
// (webhook + 5-minute catch-up) and its drain (docs/context/order-ledger.md). Read-only on Shopify.
// Production only by default; ORDER_LEDGER=on|off overrides. Records nothing until the start is set.
import('./api/_lib/order-ledger.js')
  .then((m) => m.startOrderLedgerWorker())
  .catch((e) => console.error('[order-ledger] failed to start:', e.message));
// Its platform read: Alias / StockX orders are asked for status, ship-by and label tracking (two
// GETs, read-only). ORDER_LEDGER_PLATFORM=on|off; default = where the ledger itself records.
import('./api/_lib/order-ledger-platform.js')
  .then((m) => m.startOrderLedgerPlatformWorker())
  .catch((e) => console.error('[order-ledger] platform read failed to start:', e.message));
// GOAT-only cross-check: Alias orders with no Shopify order should belong to a GOAT-only pair
// (read-only; does not need the ledger's start). LEDGER_GOAT_CHECK=on|off; default = production only.
import('./api/_lib/ledger-goat.js')
  .then((m) => m.startLedgerGoatWorker())
  .catch((e) => console.error('[ledger-goat] failed to start:', e.message));

// Order cancellations — answers a batch of photos a restart cut off (docs/context/cancellations.md).
// Production only by default: dev and prod share one Telegram bot.
import('./api/_lib/cancellations-worker.js')
  .then((m) => { m.startCancellationsWorker(); m.registerBotCommandsAtStart(); })
  .catch((e) => console.error('[cancellations] worker failed to start:', e.message));

// SHEIN live sync — SHEIN sales off Shopify every minute (behind the webhook) + the live fix
// walker's heartbeat (docs/context/shein-live-fix.md). Production only by default.
import('./api/_lib/shein-worker.js')
  .then((m) => m.startSheinWorker())
  .catch((e) => console.error('[shein-sync] failed to start:', e.message));

// StockX Reprice — sends the queued price changes and confirms them
// (docs/context/stockx-reprice.md). On wherever StockX is configured; STOCKX_REPRICE_WORKER=off stops it.
import('./api/_lib/stockx-reprice-worker.js')
  .then((m) => m.startStockxRepriceWorker())
  .catch((e) => console.error('[stockx-reprice] failed to start:', e.message));

// StockX DAILY price update — once a day: read the market, save the day's picture and (when an
// admin turned it on) lower the asks by the rules. Production only (STOCKX_DAILY=on/off).
import('./api/_lib/stockx-daily-worker.js')
  .then((m) => m.startStockxDailyWorker())
  .catch((e) => console.error('[stockx-daily] failed to start:', e.message));

// Gift card files — read on the server, so closing the page never stops it (docs/context/buy-cart.md).
import('./api/_lib/gc-read-worker.js')
  .then((m) => m.startCardReadWorker())
  .catch((e) => console.error('[gc-read] failed to start:', e.message));

// Receipt emails — ingest-raw stores each one and answers Make at once; this reads and files
// them, and picks up what a restart left in the queue (docs/context/receipts.md "The queue").
import('./api/_lib/receipt-queue.js')
  .then((m) => m.startReceiptQueueWorker())
  .catch((e) => console.error('[receipt-queue] failed to start:', e.message));

// Mailboxes read by our own server (Settings → Mailboxes, docs/context/mailboxes.md): the
// optional automatic check. Off unless an admin picks an interval; the button works without it.
import('./api/_lib/mailboxes.js')
  .then((m) => m.startMailboxWorker())
  .catch((e) => console.error('[mailboxes] failed to start:', e.message));

// Lost Package Tracker — Phase 2 asks FedEx / EasyPost about a month's Lost orders, one at a
// time, on the server; a restart carries on where it stopped (docs/context/lost-packages.md).
import('./api/_lib/lostpkg-worker.js')
  .then((m) => m.startLostPackageWorker())
  .catch((e) => console.error('[lostpkg] failed to start:', e.message));

// eBay orders — incremental sync every 30 min so late shipments show by themselves
// (docs/context/ebay-orders.md). Production only by default; EBAY_ORDERS_WATCH overrides.
import('./api/_lib/ebay-orders-worker.js')
  .then((m) => m.startEbayOrdersWorker())
  .catch((e) => console.error('[ebay-orders-worker] failed to start:', e.message));

// KicksCrew — our listings re-read every 30 min (docs/context/kickscrew.md). Read-only.
// Production only by default; KC_SYNC_WORKER=on|off overrides.
import('./api/_lib/kickscrew-worker.js')
  .then((m) => m.startKcWorker())
  .catch((e) => console.error('[kickscrew] worker failed to start:', e.message));

// POIZON orders — read from Shopify (the orders made by the POIZON app) every 10 min, for the
// POIZON page and its pick list (docs/context/poizon-orders.md). Read-only. Production only by
// default; POIZON_ORDERS_WATCH=on|off overrides.
import('./api/_lib/poizon-orders-worker.js')
  .then((m) => m.startPoizonOrdersWorker())
  .catch((e) => console.error('[poizon-orders-worker] failed to start:', e.message));

// Online orders find their own receipt: the orders recorded before this existed catch up a few
// at a time, and a number whose email wasn't in the mailbox yet is asked for again
// (docs/context/online-orders.md). Production only by default; OO_RECEIPT_WATCH=on|off overrides.
import('./api/_lib/online-order-receipts.js')
  .then((m) => m.startOnlineOrderReceiptWorker())
  .catch((e) => console.error('[online-order-receipts] failed to start:', e.message));
// …and their tracking numbers, from the store's shipping emails (one parcel per email).
// Production only by default; OO_SHIP_WATCH=on|off overrides.
import('./api/_lib/online-order-shipments.js')
  .then((m) => m.startOnlineOrderShipmentWorker())
  .catch((e) => console.error('[online-order-shipments] failed to start:', e.message));
// …and a parcel received before its number reached the order is compared with it afterwards:
// short → a case for PH with the claim photos asked of the warehouse. OO_RECEIVED_WATCH=on|off.
import('./api/_lib/online-order-received.js')
  .then((m) => m.startOnlineOrderReceivedWorker())
  .catch((e) => console.error('[online-order-received] failed to start:', e.message));

// Shopify + eBay Listings kept fresh by the server every 30 min, not only when a page is open
// (docs/context/shopify-listings.md). Production only by default; LISTINGS_WATCH=on|off overrides.
import('./api/_lib/listings-watch-worker.js')
  .then((m) => m.startListingsWatchWorker())
  .catch((e) => console.error('[listings-watch] failed to start:', e.message));

// eBay Sync: stock / price / content / new listings / ending, replacing DPL's (docs/context/ebay-sync.md).
// Production only by default; EBAY_SYNC_WORKER=on|off overrides. Every switch ships in shadow.
import('./api/_lib/ebay-sync-worker.js')
  .then((m) => m.startEbaySyncWorker())
  .catch((e) => console.error('[ebay-sync-worker] failed to start:', e.message));
