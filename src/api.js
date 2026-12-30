// Tiny frontend API client. Attaches the session token and unwraps errors.

const TOKEN_KEY = 'sb_session_token';
const USER_KEY = 'sb_user';
const UNAUTHORIZED_EVENT = 'sb:unauthorized';

// Where the session lives (owner 2026-11-15: "logged in, open a new tab, it asks me to log
// in again"). It used to be sessionStorage only, which the browser keeps PER TAB — so every
// new tab started signed out. Now the sign-in is written to BOTH:
//   localStorage   — shared by every tab of this browser, so a new tab is signed in;
//   sessionStorage — this tab's own copy, read FIRST, so a tab keeps the account it's on
//                    even if another tab signs in as someone else.
// The token still expires on the server's clock (~8 h, api/_lib/util.js signToken); an
// expired one gets a 401 → clearAuth → the sign-in screen, as before. Either store can throw
// (Safari private mode, blocked site data) — then it simply isn't used.
const read = (store, k) => { try { return store.getItem(k); } catch { return null; } };
const write = (store, k, v) => { try { store.setItem(k, v); } catch { /* not available */ } };
const drop = (store, k) => { try { store.removeItem(k); } catch { /* not available */ } };
const ss = () => (typeof sessionStorage === 'undefined' ? null : sessionStorage);
const ls = () => (typeof localStorage === 'undefined' ? null : localStorage);
// The store holding this tab's session: its own copy, else the browser's shared one.
const home = () => (ss() && read(ss(), TOKEN_KEY) ? ss() : ls());
// A tab that starts on the shared sign-in takes its own copy at once, so it stays on that
// account even if another tab later signs in as someone else.
function adoptShared() {
  if (!ss() || !ls() || read(ss(), TOKEN_KEY)) return;
  const t = read(ls(), TOKEN_KEY);
  if (!t) return;
  write(ss(), TOKEN_KEY, t);
  const u = read(ls(), USER_KEY);
  if (u) write(ss(), USER_KEY, u);
}
// A token past its expiry (the server's own `exp`, epoch ms — no clock zone involved) is
// thrown away instead of shown as signed in: with the sign-in kept in localStorage, opening
// the browser the next morning would otherwise land on a Home where every call fails.
function expired(t) {
  try {
    const body = String(t).split('.')[0].replace(/-/g, '+').replace(/_/g, '/');
    const { exp } = JSON.parse(atob(body + '='.repeat((4 - (body.length % 4)) % 4)));
    return !!exp && Date.now() > exp;
  } catch { return false; }   // unreadable here → the server decides (401)
}
function dropExpired() {
  for (const s of [ss(), ls()]) {
    const t = s && read(s, TOKEN_KEY);
    if (t && expired(t)) { drop(s, TOKEN_KEY); drop(s, USER_KEY); }
  }
}
dropExpired();
adoptShared();

// The account id the server signed into this tab's token (`uid`) — the only thing here that
// tells two accounts apart for certain: a username can be deleted and registered again.
// '' when there is no token or it cannot be read. For keying UI state only; nothing trusts it.
export function tokenUid() {
  try {
    const body = String(getToken()).split('.')[0].replace(/-/g, '+').replace(/_/g, '/');
    const { uid } = JSON.parse(atob(body + '='.repeat((4 - (body.length % 4)) % 4)));
    return uid == null ? '' : String(uid);
  } catch { return ''; }
}

export function getToken() {
  const s = home();
  return (s && read(s, TOKEN_KEY)) || '';
}
export function setToken(t) {
  if (!t) return;
  for (const s of [ss(), ls()]) if (s) write(s, TOKEN_KEY, t);
}
export function getUser() {
  const s = home();
  try { return JSON.parse((s && read(s, USER_KEY)) || 'null'); }
  catch { return null; }
}
export function setUser(u) {
  if (!u) return;
  const v = JSON.stringify(u);
  // The shared copy follows only the session it belongs to (a tab on another account
  // refreshing its own user must not rename the browser's saved sign-in).
  if (ss()) write(ss(), USER_KEY, v);
  if (ls() && (!ss() || read(ls(), TOKEN_KEY) === read(ss(), TOKEN_KEY))) write(ls(), USER_KEY, v);
}
export function clearAuth() {
  // The shared copy goes only if it is THIS tab's session (signing out of one account in one
  // tab must not sign out a different account saved by another tab).
  const mine = ss() ? read(ss(), TOKEN_KEY) : null;
  if (ls() && (!mine || read(ls(), TOKEN_KEY) === mine)) { drop(ls(), TOKEN_KEY); drop(ls(), USER_KEY); }
  if (ss()) { drop(ss(), TOKEN_KEY); drop(ss(), USER_KEY); }
}

/**
 * Another tab signed in or out: `cb(user | null)` when it changes THIS tab — signed out of
 * the same session elsewhere → null; signed in elsewhere while this tab is on the sign-in
 * screen → that user. Returns an unsubscribe.
 */
export function onAuthChange(cb) {
  if (typeof window === 'undefined') return () => {};
  const onStorage = (e) => {
    if (e.storageArea !== ls() || (e.key !== TOKEN_KEY && e.key !== USER_KEY && e.key !== null)) return;
    const mine = ss() ? read(ss(), TOKEN_KEY) : null;
    const shared = read(ls(), TOKEN_KEY);
    if (!shared) {
      // Signed out elsewhere: follow only if this tab was on that same session.
      const was = e.key === TOKEN_KEY ? e.oldValue : null;
      if (mine && (mine === was || e.key === null)) { drop(ss(), TOKEN_KEY); drop(ss(), USER_KEY); cb(null); }
    } else if (!mine && read(ls(), USER_KEY) && !expired(shared)) {
      // Signed in elsewhere while this tab had no session (the token and the user arrive as
      // two events — act once both are there).
      adoptShared();
      cb(getUser());
    }
  };
  // A 401 anywhere (an expired or revoked session): every screen goes to the sign-in, not
  // only the ones that handle `err.unauthorized` themselves.
  const onUnauthorized = () => cb(null);
  window.addEventListener('storage', onStorage);
  window.addEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
  return () => { window.removeEventListener('storage', onStorage); window.removeEventListener(UNAUTHORIZED_EVENT, onUnauthorized); };
}
// Back-compat alias used by older call sites.
export const clearToken = clearAuth;

async function request(method, path, body, { auth = true } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (auth) {
    const t = getToken();
    if (t) headers.Authorization = `Bearer ${t}`;
  }
  const res = await fetch(path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  let data = {};
  try { data = await res.json(); } catch { /* ignore */ }

  if (res.status === 401) {
    clearAuth();
    if (auth && typeof window !== 'undefined') window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
    const err = new Error(data.error || 'Session expired. Please sign in again.');
    err.unauthorized = true;
    throw err;
  }
  if (!res.ok || data.ok === false) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.data = data;
    if (res.status === 409) err.conflict = true;
    // A slow upstream is not a missing product. Flagged so a caller can say "try that
    // scan again" instead of "not found", which sends people hunting for a catalogue
    // problem that isn't there.
    if (data.timeout === true || res.status === 504) err.timeout = true;
    throw err;
  }
  return data;
}

const post = (path, body, opts) => request('POST', path, body ?? {}, opts);
const get = (path, opts) => request('GET', path, undefined, opts);

// Authenticated binary download → { blob, filename }. Parses the filename from
// Content-Disposition; falls back to the last path segment.
async function downloadBlob(path) {
  const t = getToken();
  const res = await fetch(path, { headers: t ? { Authorization: `Bearer ${t}` } : {} });
  if (res.status === 401) { clearAuth(); const err = new Error('Session expired. Please sign in again.'); err.unauthorized = true; throw err; }
  if (!res.ok) {
    let msg = `Download failed (${res.status})`;
    try { const d = await res.json(); if (d.error) msg = d.error; } catch { /* not json */ }
    throw new Error(msg);
  }
  const cd = res.headers.get('Content-Disposition') || '';
  const m = /filename="?([^"]+)"?/.exec(cd);
  const filename = m ? m[1] : path.split('/').pop();
  return { blob: await res.blob(), filename };
}

export const api = {
  // Auth
  login: (username, password) => post('/api/auth/login', { username, password }, { auth: false }),
  signup: (payload) => post('/api/auth/signup', payload, { auth: false }),
  requestReset: (username) => post('/api/auth/request-reset', { username }, { auth: false }),
  changePassword: (newPassword) => post('/api/auth/change-password', { newPassword }),
  // My alerts (the 🔔 panel): Telegram connection + which events reach me.
  myAlerts: () => get('/api/me/alerts'),
  saveMyAlerts: (patch) => post('/api/me/alerts', patch),
  telegramConnectLink: () => post('/api/me/telegram', { action: 'link' }),
  telegramSendTest: () => post('/api/me/telegram', { action: 'test' }),
  telegramDisconnect: () => post('/api/me/telegram', { action: 'disconnect' }),
  // Nudge whoever a record is waiting on (server picks the people from `to`).
  nudge: (kind, id, to, note) => post('/api/nudge', { kind, id, to, note }),
  // Admin
  adminListUsers: () => get('/api/admin/users'),
  adminReview: (userId, decision) => post('/api/admin/review', { userId, decision }),
  adminSetRole: (userId, role) => post('/api/admin/review', { userId, decision: 'role', role }),
  // Privileges are set as a WHOLE SET, so unticking is as ordinary as ticking — a
  // per-key add/remove pair would need its own "which direction" argument and could
  // drift from what the checkboxes show.
  adminSetPrivileges: (userId, privileges) => post('/api/admin/review', { userId, decision: 'privileges', privileges }),
  // Link a Telegram account so a button tap in the approval group can be recorded
  // against a real person. Empty string unlinks.
  adminSetTelegram: (userId, telegramUserId) =>
    post('/api/admin/review', { userId, decision: 'telegram', telegramUserId }),
  // A buyer's premium-shoes Telegram group (their premium cards go there). Empty clears it.
  adminSetPremiumChat: (userId, premiumChatId) =>
    post('/api/admin/review', { userId, decision: 'premium_chat', premiumChatId }),
  // A buyer's OWN buying-requests Telegram group (all their cards go there). Empty clears it.
  adminSetBuyingChat: (userId, buyingChatId) =>
    post('/api/admin/review', { userId, decision: 'buying_chat', buyingChatId }),
  adminDeleteUser: (userId) => post('/api/admin/review', { userId, decision: 'delete' }),
  adminResetPassword: (userId) => post('/api/admin/reset-password', { userId }),
  // App settings (price margin, …). GET is any authed user; POST is admin/superadmin.
  getSettings: () => get('/api/settings'),
  setPriceMarkup: (priceMarkupPct) => post('/api/settings', { priceMarkupPct }),
  // Where suppliers send their boxes (also printed on the manifest). Admin-only write.
  setShipTo: (shipTo) => post('/api/settings', { shipTo }),
  // Settings → Mailboxes: the Gmail / Yahoo accounts our server reads itself (docs/context/mailboxes.md).
  mailAccounts: () => get('/api/mail/accounts'),
  mailAccountAction: (body) => post('/api/mail/accounts', body),
  mailSearch: (q) => get(`/api/mail/search?q=${encodeURIComponent(q)}`),
  // Sold Pairs: a day's Shopify orders, each pair next to our inbound record (read-only).
  soldPairs: (from, to) => get(`/api/sold-pairs?${new URLSearchParams({ from, to }).toString()}`),
  // Order ledger: reservations from Shopify orders (On hand − Committed = Available).
  orderLedger: () => get('/api/order-ledger'),
  orderLedgerSku: (sku) => get(`/api/order-ledger?${new URLSearchParams({ sku }).toString()}`),
  orderLedgerStart: (start) => post('/api/order-ledger', { start }),
  orderLedgerDesk: () => get('/api/order-ledger?view=desk'),
  orderLedgerAct: (body) => post('/api/order-ledger', body),
  orderLedgerGoat: () => get('/api/order-ledger-goat'),
  orderLedgerGoatAct: (body) => post('/api/order-ledger-goat', body),
  // Our count against Shopify's (admin, read-only): filter = all | more | less | not_on_shopify | only_shopify.
  orderLedgerDiff: ({ filter = 'all', q = '', all = false } = {}) => get(`/api/order-ledger-diff?${new URLSearchParams({ filter, q, ...(all ? { all: '1' } : {}) }).toString()}`),
  // Orders to ship + the Cancelled order button (warehouse + admin).
  ordersToShip: () => get('/api/orders-to-ship'),
  orderToShipCancel: (id, reason) => post('/api/orders-to-ship', { cancel: id, reason }),
  mailOrderFind: (q, { from = '', to = '' } = {}) => get(`/api/mail/order-find?${new URLSearchParams({ q, ...(from ? { from } : {}), ...(to ? { to } : {}) }).toString()}`),
  mailRead: ({ account, folder, uid }) => get(`/api/mail/search?account=${account}&folder=${encodeURIComponent(folder)}&uid=${uid}`),
  // Product search + sheet
  searchUpc: (upc) => post('/api/upc-search', { upc }),
  upcForSize: (sku, size) => get(`/api/upc-for-size?sku=${encodeURIComponent(sku)}&size=${encodeURIComponent(size)}`),
  setItemUpc: (vin, upc, force = false) => post('/api/items/set-upc', { vin, upc, ...(force ? { force: true } : {}) }),
  // Correct a style code the catalogue got wrong off the box UPC (inventory.md).
  skuSiblings: (vin) => get(`/api/items/set-sku?vin=${encodeURIComponent(vin)}`),
  setItemSku: (body) => post('/api/items/set-sku', body),
  // Correct a size declared wrong at receiving (inventory.md). GET previews how many
  // pairs went in on the same line; POST normalizes the size server-side.
  sizeSiblings: (vin) => get(`/api/items/set-size?vin=${encodeURIComponent(vin)}`),
  setItemSize: (body) => post('/api/items/set-size', body),
  // Code only — the server resolves the style AND the size itself, because a UPC
  // belongs to ONE size's box and a client-supplied size is a guess. Two phases:
  // without `confirm` it just asks (nothing is written); `confirm` carries back the
  // style + size the person was actually shown, and the server refuses it if its
  // own lookup no longer agrees.
  backfillUpc: (upc, confirm) => post('/api/items/backfill-upc', confirm ? { upc, confirm } : { upc }),
  // The day's inbound feed. Read-only and courier-free: the tracking webhook has
  // already written every field this returns.
  inbound: () => get('/api/inbound'),
  expected: () => get('/api/expected'),
  // PO labels + online orders not delivered and not received (Undelivered Tracking).
  undelivered: (days = '90') => get(`/api/undelivered?days=${encodeURIComponent(days)}`),
  // Restock (docs/context/restock.md): the list is worked out on the server; the page reads it.
  restock: ({ q = '', state = '', covered = false, limit = 200, view = '' } = {}) => get(`/api/restock?q=${encodeURIComponent(q)}&state=${encodeURIComponent(state)}&limit=${limit}${covered ? '&covered=1' : ''}${view ? `&view=${view}` : ''}`),
  restockRun: () => post('/api/restock/run', {}),
  // Stadium Goods daily check (docs/context/sg-daily.md): from / to are EST wall-clock values ("2026-12-23T15:00"), blank = since the last file.
  sgDaily: ({ from = '', to = '' } = {}) => get(`/api/sg-daily?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`),
  sgDailySettings: (body) => post('/api/sg-daily/settings', body),
  // The Low Stock gallery (suppliers switched on for it + staff): photo cards, the most sold in `days` first.
  restockGallery: (days = 30) => get(`/api/restock/gallery?days=${encodeURIComponent(days)}`),
  restockGalleryRefresh: () => post('/api/restock/gallery', {}),
  restockSettings: () => get('/api/restock/settings'),
  restockSettingsSave: (body) => post('/api/restock/settings', body),
  iiExport: () => get('/api/ii-export'),
  iiExportPrice: (skus) => post('/api/ii-export/price', { skus }),
  iiExportRows: (vins) => post('/api/ii-export/rows', { vins }),
  iiEntry: (device) => get(`/api/ii-export/entry?device=${encodeURIComponent(device || '')}`),
  iiEntryLight: (since) => get(`/api/ii-export/entry?light=1${since ? `&since=${encodeURIComponent(since)}` : ''}`),
  iiEntryHistory: (code) => get(`/api/ii-export/entry?history=${encodeURIComponent(code)}`),
  iiEntryAct: (action, code, extra = {}) => post('/api/ii-export/entry', { action, code, ...extra }),
  markDelivered: (number, on, note) => post('/api/undelivered/mark', { number, on, note }),
  unmarkDelivered: (number) => post('/api/undelivered/mark', { number, undo: true }),
  // Pull the latest from 17TRACK for every number with no movement for `stalledDays`.
  recheckStalled: (stalledDays = 5) => post('/api/undelivered/recheck', { stalledDays }),
  recheckLast: () => get('/api/undelivered/recheck'),
  // Lost Package Tracker Tool (docs/context/lost-packages.md).
  lostRuns: () => get('/api/lost-packages/runs'),
  lostCreateRun: (body) => post('/api/lost-packages/runs', body),
  lostAddOrders: (runId, orders) => post('/api/lost-packages/orders', { runId, orders }),
  lostRun: (runId) => get(`/api/lost-packages/orders?run=${encodeURIComponent(runId)}`),
  lostPhase2: (runId, action) => post('/api/lost-packages/phase2', { runId, action }),
  lostRemove: (runId, ids, removed = true) => post('/api/lost-packages/remove', { runId, ids, removed }),
  cancellations: ({ from = null, to = null } = {}) => get(`/api/cancellations/list?${new URLSearchParams({ ...(from ? { from } : {}), ...(to ? { to } : {}) })}`),
  cancellation: (id) => get(`/api/cancellations/get?id=${encodeURIComponent(id)}`),
  saveCancellation: (row) => post('/api/cancellations/save', row),
  markCancellationSent: (id, on = true) => post('/api/cancellations/action', { id, action: on ? 'submit' : 'unsubmit' }),
  // Many at once — "mark everything shown as sent".
  markCancellationsSent: (ids) => post('/api/cancellations/action', { ids, action: 'submit' }),
  removeCancellation: (id, reason) => post('/api/cancellations/action', { id, action: 'remove', reason }),
  // Inbound issues (docs/context/inbound-issues.md)
  inboundIssues: (view = 'open', days = '30', from = '', sup = '', q = '') => get(`/api/inbound-issues/list?view=${encodeURIComponent(view)}&days=${encodeURIComponent(days)}${from ? `&from=${encodeURIComponent(from)}` : ''}${from === 'supplier' && sup ? `&sup=${encodeURIComponent(sup)}` : ''}${q ? `&q=${encodeURIComponent(q)}` : ''}`),
  inboundIssue: (id) => get(`/api/inbound-issues/get?id=${encodeURIComponent(id)}`),
  inboundIssuePairs: (id) => get(`/api/inbound-issues/get?id=${encodeURIComponent(id)}&pairs=1`),
  inboundIssueAction: (id, action, extra = {}) => post('/api/inbound-issues/action', { id, action, ...extra }),
  reportInboundIssue: (body) => post('/api/inbound-issues/report', body),
  markNotSellable: (vins, note = '') => post('/api/inbound-issues/unsellable', { vins, note }),
  inboundIssueOrderSearch: (id, orderNumber, merchant = '') => post('/api/inbound-issues/order-search', { id, orderNumber, merchant }),
  inboundIssueOrderEmailUse: (id, key, on) => post('/api/inbound-issues/order-search', { id, action: 'use', key, on }),
  inboundIssueOrderReceived: (id) => post('/api/inbound-issues/order-search', { id, action: 'received' }),
  orderMerchants: () => get('/api/inbound-issues/merchants'),
  addOrderMerchant: (name) => post('/api/inbound-issues/merchants', { name }),
  inboundIssuePhotoSign: (contentType, id = null) => post('/api/inbound-issues/photo-sign', { contentType, id }),
  // Manifest discrepancy report: its cases are on Inbound Issues (docs/context/manifest-reports.md)
  reportManifestDiscrepancy: (body) => post('/api/inbound-issues/manifest-report', body),
  cancellationPhoto: (photoId) => downloadBlob(`/api/cancellations/photo?id=${encodeURIComponent(photoId)}`),
  searchSku: (sku) => post('/api/sku-search', { sku }),
  // GS received as men's: what this GS code was last received as (receiving.md).
  mensFor: (sku, name = '') => get(`/api/items/mens-for?sku=${encodeURIComponent(sku)}${name ? `&name=${encodeURIComponent(name)}` : ''}`),
  // v4 — receiving / batches
  suppliers: () => get('/api/suppliers'),
  // Warehouse locations ("Inbounding from" / "Counting at"): the saved list, and add one.
  inboundSites: () => get('/api/inbound-sites'),
  addInboundSite: (label) => post('/api/inbound-sites', { label }),
  renameInboundSite: (key, label) => post('/api/inbound-sites', { key, label }),
  checkTracking: (tracking, exceptBatch = null) => get(`/api/batches/check-tracking?tracking=${encodeURIComponent(tracking)}${exceptBatch ? `&exceptBatch=${encodeURIComponent(exceptBatch)}` : ''}`),
  trackingDuplicates: (params = {}) => get(`/api/tracking-duplicates?${new URLSearchParams(Object.entries(params).filter(([, v]) => v)).toString()}`),
  setTrackingDuplicate: (id, handled, note) => post('/api/tracking-duplicates', { id, handled, note }),
  batchCommit: (payload) => post('/api/batches/commit', payload),
  // v6 — multi-box batches (Feature 7)
  createOpenBatch: (batch) => post('/api/batches/create-open', { batch }),
  // `poBoxId` = the label this box is (store orders must agree with the carton's number);
  // `untied` = receive a store-order box not tied to a store (tied on the order later).
  batchAddBox: (batchId, trackingNumber, boxNumber = null, { poBoxId = null, untied = false } = {}) =>
    post('/api/batches/add-box', { batchId, trackingNumber, boxNumber, poBoxId, untied }),
  batchSyncBoxes: (batchId, boxes) => post('/api/batches/sync-boxes', { batchId, boxes }),
  batchRenumberBox: (batchId, boxId, boxNumber) => post('/api/batches/renumber-box', { batchId, boxId, boxNumber }),
  batchReopenBox: (batchId, boxId) => post('/api/batches/reopen-box', { batchId, boxId }),
  boxCommit: (payload) => post('/api/batches/box-commit', payload),
  openBatches: () => get('/api/batches/open-list'),
  batchFull: (id) => get(`/api/batches/full?id=${encodeURIComponent(id)}`),
  batchSetStatus: (id, status) => post('/api/batches/set-status', { id, status }),
  batchSetExpected: (batchId, expectedBoxes) => post('/api/batches/set-expected', { batchId, expectedBoxes }),
  batchDelete: (batchId, reason) => post('/api/batches/delete', { batchId, reason }),
  // v6 — listing photos (per SKU, stored in Cloudflare R2)
  photoList: (sku) => get(`/api/photos/list?sku=${encodeURIComponent(sku)}`),
  // `source` (optional) = 'warehouse' (default) | 'ph_edited'. Omit for warehouse capture.
  photoDownload: (sku, source) => downloadBlob(`/api/photos/download?sku=${encodeURIComponent(sku)}${source ? `&source=${source}` : ''}`),
  photoSign: (sku, angle, contentType, source) => post('/api/photos/sign', { sku, angle, contentType, source }),
  photoSignIssue: (vin, contentType) => post('/api/photos/sign-issue', { vin, contentType }),
  photoAttach: (sku, angle, url, source) => post('/api/photos/attach', { sku, angle, url, source }),
  photoRemove: (sku, angle, source) => post('/api/photos/remove', { sku, angle, source }),
  // Image Finder — source StockX renders (hero + 360° spin) for a SKU, then import
  // the picked angles into R2 as ph_edited listing photos.
  // `all` = also query the metered GOAT/StockX catalogue even when a brand feed answered
  // (the "Also search GOAT/StockX" button). The default search skips it to save calls.
  imageFinderSearch: (sku, all = false) =>
    get(`/api/images/search?sku=${encodeURIComponent(sku)}${all ? '&all=1' : ''}`),
  imageFinderImport: (sku, picks) => post('/api/images/import', { sku, picks }),
  // Cut a shoe out for the live position/resize editor → { cutoutUrl, bbox, width, height }.
  imageFinderCutout: (sku, url) => post('/api/images/cutout', { sku, url }),
  // Brand & Fill — composite picks onto the template with name+SKU, + spec + welcome.
  // `size` = output resolution (1600 default, or 1400 for eBay's recommendation).
  // `mode` = 'preview' (data-URI results, nothing saved) or 'commit' (persist to R2).
  imageFinderBrand: (sku, title, picks, includeSpec, includeWelcome, size, mode = 'preview') =>
    post('/api/images/brand', { sku, title, picks, includeSpec, includeWelcome, size, mode }),
  reserveVins: (count, dateReceived) => post('/api/vins/reserve', { count, dateReceived }),
  // Pre-printed 1ID roll stock ("VIN Project").
  mintVins: (count) => post('/api/vins/mint', { count }),
  vinStock: () => get('/api/vins/stock'),
  vinRun: (run) => get(`/api/vins/stock?run=${encodeURIComponent(run)}`),
  checkVin: (vin) => get(`/api/vins/check?vin=${encodeURIComponent(vin)}`),
  voidVins: (vins) => post('/api/vins/void', { vins }),
  // `q` (a tracking number or batch code) makes this a SERVER search across every batch
  // rather than a filter over one page; `page` is 1-based and pages both — see
  // api/batches/list.js, which owns the page size and returns it with the rows.
  // Merge tools (superadmin only) — preview first, apply second, deliberately two calls.
  previewSupplierMerge: (from, to) => get(`/api/admin/merge-suppliers?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`),
  mergeSuppliers: (from, to) => post('/api/admin/merge-suppliers', { from, to }),
  previewBatchMerge: (source, target) => get(`/api/admin/merge-batches?source=${source}&target=${target}`),
  mergeBatches: (source, target) => post('/api/admin/merge-batches', { source, target }),
  batchFilterOptions: () => get('/api/batches/filter-options'),
  batchList: ({ kind, q, page, excludeOpen, from, to, supplier, po, audit } = {}) => {
    const p = new URLSearchParams();
    if (kind) p.set('kind', kind);
    if (q) p.set('q', q);
    if (page && page > 1) p.set('page', String(page));
    if (excludeOpen) p.set('excludeOpen', '1');
    if (from) p.set('from', from);
    if (to) p.set('to', to);
    if (supplier) p.set('supplier', supplier);
    if (po) p.set('po', po);
    if (audit) p.set('audit', audit);
    const qs = p.toString();
    return get(`/api/batches/list${qs ? `?${qs}` : ''}`);
  },
  // Sign off the audit on a batch received without a manifest.
  batchAudit: (batchId, note) => post('/api/batches/audit', { batchId, note }),
  // "Take it": claim / hand back a no-manifest audit so two people never work one batch.
  batchAuditTake: (batchId, action = 'take', takenAt) => post('/api/batches/audit-take', { batchId, action, takenAt }),
  batchGet: (id) => get(`/api/batches/get?id=${encodeURIComponent(id)}`),
  itemLookup: (code) => get(`/api/items/lookup?code=${encodeURIComponent(code)}`),
  shopifyCheck: (sku) => get(`/api/items/shopify-check?sku=${encodeURIComponent(sku)}`),
  // Stock Check: one scan (VIN / UPC / SKU) → the shoe, size, Shopify's count, the pair's state.
  stockCheck: (code, { size = '', countId = null, via = null, recheck = false } = {}) =>
    post('/api/items/stock-check', { code, ...(size ? { size } : {}), ...(countId != null ? { countId } : {}), ...(via ? { via } : {}), ...(recheck ? { recheck } : {}) }),
  stockCountOpen: () => get('/api/items/stock-count'),
  stockCount: (action, body = {}) => post('/api/items/stock-count', { action, ...body }),
  // Full warehouse recount (docs/context/recount.md). The server decides every scan.
  recount: () => get('/api/recount'),
  recountAction: (action, body = {}) => post('/api/recount', { action, ...body }),
  recountScan: (action, body = {}) => post('/api/recount/scan', { action, ...body }),
  recountReport: (list, id = null, extra = {}) => get(`/api/recount/report?${new URLSearchParams({ list, ...(id ? { id: String(id) } : {}), ...extra })}`),
  myScans: ({ from, to, user = '' }) => get(`/api/items/my-scans?${new URLSearchParams({ from, to, ...(user ? { user } : {}) })}`),
  // Exact UPC/SKU match against our own stock (Box Labels asks this before the catalogue).
  itemsFind: (code) => get(`/api/items/find?code=${encodeURIComponent(code)}`),
  // Shelf locations (put-away + management)
  locationLookup: (code) => get(`/api/locations/lookup?code=${encodeURIComponent(code)}`),
  shelveItems: (locationCode, units) => post('/api/items/shelve', { locationCode, units }),
  locationList: (p = {}) => get(`/api/locations?${new URLSearchParams(Object.fromEntries(Object.entries(p).filter(([, v]) => v != null && v !== ''))).toString()}`),
  locationItems: (id) => get(`/api/locations/items?id=${encodeURIComponent(id)}`),
  // A saved location's pairs that are on none of its shelves ('__none' = a key nobody saved). Paged.
  locationSiteItems: (site, { limit = 100, offset = 0, q = '' } = {}) => get(`/api/locations/items?site=${encodeURIComponent(site)}&limit=${limit}&offset=${offset}${q ? `&q=${encodeURIComponent(q)}` : ''}`),
  // Count Existing Stock → Counted old stock, and its check against Shopify (existing-stock.md).
  existingStockList: (p = {}) => get(`/api/existing-stock/list?${new URLSearchParams(Object.fromEntries(Object.entries(p).filter(([, v]) => v != null && v !== ''))).toString()}`),
  existingCheckStart: (payload) => post('/api/existing-stock/check', payload),
  existingCheckRun: (id = null) => get(`/api/existing-stock/check${id ? `?run=${encodeURIComponent(id)}` : ''}`),
  existingCheckExport: (p = {}) => get(`/api/existing-stock/check?${new URLSearchParams({ export: '1', ...Object.fromEntries(Object.entries(p).filter(([, v]) => v != null && v !== '')) }).toString()}`),
  locationCreate: (payload) => post('/api/locations/create', payload),
  locationBulk: (payload) => post('/api/locations/bulk', payload),
  locationUpdate: (id, patch) => post('/api/locations/update', { id, ...patch }),
  locationDelete: (id) => post('/api/locations/delete', { id }),
  // Rename/move a whole node of the tree (site | area | row | bay). dryRun previews the
  // barcode changes without writing.
  locationRenameGroup: (payload) => post('/api/locations/rename-group', payload),
  // Delete a whole node of the tree (site | area | row | bay) — every shelf under it.
  // dryRun counts what would go without writing; live stock 409s and deletes nothing.
  locationDeleteGroup: (payload) => post('/api/locations/delete-group', payload),
  itemHistory: (vins) => get(`/api/items/history?vins=${encodeURIComponent((vins || []).join(','))}`),
  itemEvent: (vin, type, details) => post('/api/items/event', { vin, type, details }),
  // The same, refused (409 `status_changed`) when the pair is no longer in the status the screen showed.
  itemEventIf: (vin, type, details, ifStatus) => post('/api/items/event', { vin, type, details, ifStatus }),
  rescaleItem: (vin, status, note, reason) => post('/api/items/rescale', { vin, status, note, reason }),
  // The Rescale wizard's Finish: a slice of the scanned list in one request → { done, failed }.
  rescaleBulk: (units, reason) => post('/api/items/rescale-bulk', { units, reason }),
  itemsQuery: (params) => get(`/api/items/query?${new URLSearchParams(params).toString()}`),
  // On hand / Committed / Available for the shoes on the Inventory list (order ledger), one read.
  itemsStock: (skus) => post('/api/items/stock', { skus }),
  noBoxList: (from, to) => get(`/api/items/no-box?${new URLSearchParams({ ...(from ? { from } : {}), ...(to ? { to } : {}) }).toString()}`),
  // In-Store Listing worklist + per-store (Alias/StockX/Shopify) flag updates.
  instoreList: (from, to) => get(`/api/items/instore-list?${new URLSearchParams({ ...(from ? { from } : {}), ...(to ? { to } : {}) }).toString()}`),
  instoreListed: (vins, flags) => post('/api/items/instore-listed', { vins, ...flags }),
  // Costs page: the "no cost on file" backlog, a SKU lookup for fixing one that's
  // already there, and the save. Blank cost clears to unknown, never to $0.
  costsList: (from, to, mode, supplier, all) => get(`/api/items/costs?${new URLSearchParams({ ...(from ? { from } : {}), ...(to ? { to } : {}), ...(mode ? { mode } : {}), ...(supplier ? { supplier } : {}), ...(all ? { all: '1' } : {}) }).toString()}`),
  // The filled-in export uploaded back: preview (writes nothing), then apply.
  costImport: (body) => post('/api/items/cost-import', body),
  // Costs read out of the stores' emails: the latest run (or one), and start / stop / apply.
  costEmails: (id, rows) => get(`/api/items/cost-emails?${new URLSearchParams({ ...(id ? { id } : {}), ...(rows ? { rows: '1' } : {}) }).toString()}`),
  costEmailsScope: (f) => get(`/api/items/cost-emails?${new URLSearchParams({ scope: '1', ...(f.supplier ? { supplier: f.supplier } : {}), ...(f.from ? { from: f.from } : {}), ...(f.to ? { to: f.to } : {}), ...(f.sku ? { sku: f.sku } : {}) }).toString()}`),
  costEmailsAct: (body) => post('/api/items/cost-emails', body),
  costsSearch: (q) => get(`/api/items/costs?q=${encodeURIComponent(q)}`),
  costLookup: (q) => get(`/api/items/cost-lookup${q ? `?q=${encodeURIComponent(q)}` : ''}`),
  setItemsCost: (vins, cost) => post('/api/items/set-cost', { vins, cost }),
  // Fill blank costs from the PO's shelf price (admin). Preview writes nothing.
  costBackfillPreview: () => get('/api/items/cost-backfill'),
  costBackfillApply: () => post('/api/items/cost-backfill', { apply: true }),
  pendingCounts: () => get('/api/items/pending-counts'),
  boxFound: (vin) => post('/api/items/box-found', { vin }),
  // Box swap pending (no-box.md "Box swap"): the pairs waiting, and putting one in its box
  // with its VIN sticker ({ itemId | upc | sku+size, vin? } — no vin = keep and print its own).
  boxSwapList: (q = '') => get(`/api/items/box-swap${q ? `?q=${encodeURIComponent(q)}` : ''}`),
  boxSwap: (payload) => post('/api/items/box-swap', payload),
  restockDone: (vins) => post('/api/items/restock-done', { vins }),
  // PH-requested rescales
  rescaleRequestCreate: (payload) => post('/api/rescale-requests/create', payload),
  rescaleRequestList: (status, from, to) => get(`/api/rescale-requests/list?${new URLSearchParams({ ...(status ? { status } : {}), ...(from ? { from } : {}), ...(to ? { to } : {}) }).toString()}`),
  rescaleRequestAudit: (id, actualSizes, note) => post('/api/rescale-requests/audit', { id, actualSizes, note }),
  // One scanned 1ID / box barcode, resolved against THIS request (its style code, its
  // sizes, our own stock). Reads only — the count is still submitted in one go.
  rescaleAuditScan: (id, code) => post('/api/rescale-requests/audit-scan', { id, code }),
  rescaleRequestListUpdate: (id, listing, baseListedAt) => post('/api/rescale-requests/list-update', { id, listing, baseListedAt }),
  // PH-only (the server refuses anyone else, admin included).
  rescaleRequestCancel: (id, note) => post('/api/rescale-requests/cancel', { id, note }),
  rescaleRequestUpdate: (id, payload) => post('/api/rescale-requests/update', { id, ...payload }),
  rescaleRequestClose: (id) => post('/api/rescale-requests/close', { id }),
  // Generic Alias GI lookup (no save) — used by the PH grid + rescale listing editor.
  phGiLookup: (sku, sizes) => post('/api/ph/gi-lookup', { sku, sizes }),
  // Read-only price inquiry (no save) — GI + Final + lowest/highest/last-sold, PH Price Inquiry page.
  phPriceInquiry: (sku, sizes, consigned = true) => post('/api/ph/price-inquiry', { sku, sizes, consigned }),
  // Same engine as phPriceInquiry, but reachable by the WAREHOUSE too — the Payout
  // Calculator is used standing in a store deciding whether to buy (api/payout/quote.js).
  payoutQuote: (sku, sizes, consigned = true) => post('/api/payout/quote', { sku, sizes, consigned }),
  payoutBatch: (skus, consigned = false, { hierarchy = false, sales = false, stock = false } = {}) => post('/api/payout/batch', { skus, consigned, hierarchy, ...(sales ? { sales: true } : {}), ...(stock ? { stock: true } : {}) }),
  // Today's market for pairs we already own — the "now" half of "was this a good buy?" (api/payout/today.js).
  payoutToday: (pairs) => post('/api/payout/today', { pairs }),
  // Supplier presets for the calculator's Store cost step (api/payout/presets.js).
  // SHARED, unlike prefs.payoutRates: a supplier's tip fee is a fact about the
  // supplier, not about the device it was typed on.
  payoutCriteria: () => get('/api/payout/criteria'),
  payoutCriteriaSave: (criteria) => post('/api/payout/criteria', { criteria }),
  payoutPresets: () => get('/api/payout/presets'),
  payoutPresetSave: (preset) => post('/api/payout/presets', { preset }),
  payoutPresetDelete: (deleteId) => post('/api/payout/presets', { deleteId }),
  // The one stack a shipment was bought at: the PO's supplier account first, else the
  // supplier name picked at receiving. `{ preset, via }`, preset null when unlinked.
  // Platform Profit report: on-hand stock per SKU + size with its landed cost.
  platformProfitStock: () => get('/api/ph/platform-profit'),
  // Email receipts + the addresses buyers purchase with (docs/context/receipts.md).
  // "Check mailboxes" on Receipts (docs/context/receipts.md).
  receiptSweepStatus: () => get('/api/receipts/sweep'),
  receiptSweep: (body = {}) => post('/api/receipts/sweep', body),
  receipts: (params = {}) => get(`/api/receipts/list?${new URLSearchParams(Object.entries(params).filter(([, v]) => v !== '' && v != null)).toString()}`),
  receipt: (id) => get(`/api/receipts/list?id=${encodeURIComponent(id)}`),
  assignReceipt: (id, userId) => post('/api/receipts/assign', { id, userId }),
  purchaseEmails: (all = false) => get(`/api/purchase-emails${all ? '?all=1' : ''}`),
  addPurchaseEmail: (email, userId = null) => post('/api/purchase-emails', { action: 'add', email, ...(userId ? { userId } : {}) }),
  removePurchaseEmail: (id) => post('/api/purchase-emails', { action: 'remove', id }),
  // Buy Log (docs/context/buy-log.md)
  buyLogs: ({ q = '', from = '', to = '' } = {}) => get(`/api/buy-log/list?${new URLSearchParams(Object.fromEntries(Object.entries({ q, from, to }).filter(([, v]) => v)))}`),
  buyLog: (id) => get(`/api/buy-log/list?id=${encodeURIComponent(id)}`),
  buyLogSave: (body) => post('/api/buy-log/save', body),
  buyLogAct: (body) => post('/api/buy-log/action', body),
  buyLogProofSign: (id, contentType) => post('/api/buy-log/proof-sign', { id, contentType }),
  onlineOrders: ({ q = '', view = 'all' } = {}) => get(`/api/online-orders/list?view=${encodeURIComponent(view)}${q ? `&q=${encodeURIComponent(q)}` : ''}`),
  onlineOrder: (id) => get(`/api/online-orders/get?id=${encodeURIComponent(id)}`),
  onlineOrderFindReceipt: (id) => post('/api/online-orders/receipt', { id }),
  saveOnlineOrder: (order) => post('/api/online-orders/save', order),
  onlineOrderLine: (body) => post('/api/online-orders/line', body),
  receiveOnlineOrder: (id, counts) => post('/api/online-orders/receive', { id, counts }),
  deleteOnlineOrder: (id) => post('/api/online-orders/delete', { id }),
  presellListingsCreate: (body) => post('/api/presell-listings/create', body),
  presellListingsAnnounce: (body) => post('/api/presell-listings/announce', body),
  // eBay reprice: one batch (≤ 25) of style code + size → market price (api/ebay-reprice/prices.js).
  // Shopify Listings (PH): every variant / save edited fields live / recent edits.
  shopifyListingsVariants: () => get('/api/shopify-listings/variants'),
  // "Check now": the server re-reads every Shopify variant (and the market) by itself.
  shopifyListingsCheck: () => post('/api/shopify-listings/variants', {}),
  shopifyListingsSave: (body) => post('/api/shopify-listings/save', body),
  shopifyListingsHistory: () => get('/api/shopify-listings/history'),
  ebayRepricePrices: (jobs) => post('/api/ebay-reprice/prices', { jobs }),
  // eBay Sync (our own DPL, docs/ebay-sync-plan.md). Writes need admin / Connect integrations.
  ebaySyncStatus: () => get('/api/ebay-sync/status'),
  ebaySyncSettings: (body) => post('/api/ebay-sync/settings', body),
  ebaySyncRun: (pass, extra) => post('/api/ebay-sync/run', { pass, ...extra }),
  ebaySyncProducts: ({ tab, q, offset } = {}) => get(`/api/ebay-sync/products?tab=${encodeURIComponent(tab || 'needs_attention')}&q=${encodeURIComponent(q || '')}&offset=${offset || 0}`),
  ebaySyncProductAction: (productId, action) => post('/api/ebay-sync/products', { productId, action }),
  // eBay-only edits: title / description / photos for eBay instead of Shopify's (Shopify is never written).
  ebaySyncEditInfo: (productId) => get(`/api/ebay-sync/edit?productId=${encodeURIComponent(productId)}`),
  ebaySyncEditSave: (productId, edit) => post('/api/ebay-sync/edit', { productId, ...edit }),
  ebaySyncEditClear: (productId) => post('/api/ebay-sync/edit', { productId, clear: true }),
  // Same SKU on two of our eBay listings: list them, end the one a person picks.
  ebaySyncDuplicates: (productId) => get(`/api/ebay-sync/duplicates?productId=${encodeURIComponent(productId)}`),
  ebaySyncEndDuplicate: (productId, endItemId, keepItemId, acceptLoss = false) => post('/api/ebay-sync/duplicates', { productId, endItemId, keepItemId, acceptLoss }),
  ebaySyncListings: ({ filter, q, offset } = {}) => get(`/api/ebay-sync/listings?filter=${encodeURIComponent(filter || 'all')}&q=${encodeURIComponent(q || '')}&offset=${offset || 0}`),
  ebaySyncInventory: ({ q, offset } = {}) => get(`/api/ebay-sync/inventory?q=${encodeURIComponent(q || '')}&offset=${offset || 0}`),
  ebaySyncProfiles: () => get('/api/ebay-sync/profiles'),
  ebaySyncProfileSave: (profile) => post('/api/ebay-sync/profiles', profile),
  ebaySyncLog: ({ domain, mode, offset } = {}) => get(`/api/ebay-sync/log?domain=${encodeURIComponent(domain || '')}&mode=${encodeURIComponent(mode || '')}&offset=${offset || 0}`),
  ebayStatus: () => get('/api/ebay/status'),
  ebayConnect: (back) => post('/api/ebay/connect', { back }),
  ebayDisconnect: () => post('/api/ebay/connect', { disconnect: true }),
  ebayPull: () => post('/api/ebay/pull', {}),
  ebayListings: () => get('/api/ebay/pull'),
  ebayEnd: (itemIds) => post('/api/ebay/end', { itemIds }),
  ebayEnds: () => get('/api/ebay/end'),
  ebayReprice: (changes, allowBig) => post('/api/ebay/reprice', { changes, allowBig }),
  ebayPriceEdits: () => get('/api/ebay/reprice'),
  // StockX Listings + Reprice (docs/context/stockx-reprice.md).
  stockxListings: () => get('/api/stockx/listings'),
  stockxPull: () => post('/api/stockx/listings', { pull: true }),
  stockxReprice: (payload) => post('/api/stockx/reprice', payload),
  stockxRepriceCancel: () => post('/api/stockx/reprice', { cancel: true }),
  stockxEdits: () => get('/api/stockx/reprice'),
  stockxLock: (listingIds, lock, note) => post('/api/stockx/lock', { listingIds, lock, note }),
  stockxDaily: () => get('/api/stockx/daily'),
  stockxDailySettings: (settings) => post('/api/stockx/daily', { settings }),
  stockxDailyRun: () => post('/api/stockx/daily', { run: true }),
  stockxTeach: (variantIds, teach) => post('/api/stockx/daily', { teach: { variantIds, ...teach } }),
  // 🔒 Keep price on a whole listing — no reprice run touches it (lock:false = unlock).
  ebayLock: (itemId, lock, note) => post('/api/ebay/lock', { itemId, lock, note }),
  ebayLockMany: (itemIds, lock, note) => post('/api/ebay/lock', { itemIds, lock, note }),
  ebayCoupons: () => get('/api/ebay/coupons'),
  ebayOrders: (from, to) => get(`/api/ebay/orders?from=${encodeURIComponent(from || '')}&to=${encodeURIComponent(to || '')}`),
  ebayOrdersSync: (from) => post('/api/ebay/orders', { from: from || null }),
  ebaySlipSettings: () => get('/api/ebay/packing-slips'),
  ebaySlipSettingsSave: (settings, version) => post('/api/ebay/packing-slips', { settings, version }),
  ebayPackingSlips: (orderIds) => post('/api/ebay/packing-slips', { orderIds }),
  sheinStatus: () => get('/api/shein/status'),
  sheinConnect: () => post('/api/shein/connect', {}),
  sheinLinks: () => get('/api/shein/links'),
  sheinLinksSave: (links) => post('/api/shein/links', { links }),
  sheinLinksClear: (ids) => post('/api/shein/links', { clear: ids }),
  sheinFixAi: (products) => post('/api/shein-fix/ai', { products }),
  sheinLive: () => get('/api/shein/live'),
  poizonOrders: (from, to) => get(`/api/poizon/orders?from=${encodeURIComponent(from || '')}&to=${encodeURIComponent(to || '')}`),
  poizonOrdersSync: () => post('/api/poizon/orders', {}),
  kcListings: () => get('/api/kickscrew/listings'),
  kcSync: () => post('/api/kickscrew/listings', {}),
  // Correct a style code (per Shopify product) and/or a size (per variant). `shopify: false`
  // keeps it on the KicksCrew page only; `true` writes the Shopify listing. `clear` undoes
  // a page-only correction.
  kcFix: (body) => post('/api/kickscrew/fix', body),
  // Oversell check → Correct count. `kcQtyCheck` reads Shopify and KicksCrew LIVE for one
  // line (writes nothing); `kcQtySet` sets that KicksCrew listing's quantity.
  kcQtyCheck: (key) => post('/api/kickscrew/qty', { key, check: true }),
  kcQtySet: (key, qty) => post('/api/kickscrew/qty', { key, qty, check: false }),
  kcSubmit: (keys, pct = 100, dryRun = true) => post('/api/kickscrew/submit', { keys, pct, dryRun }),
  sheinOrders: (from, to) => get(`/api/shein/orders?from=${encodeURIComponent(from || '')}&to=${encodeURIComponent(to || '')}`),
  sheinLiveAllItems: (runId) => get(`/api/shein/live?run=${encodeURIComponent(runId)}&all=1`),
  sheinLiveAction: (body) => post('/api/shein/live', body),
  sheinShoe: (spu) => get(`/api/shein/live?shoe=${encodeURIComponent(spu)}`),
  // SHEIN Listings (docs/context/shein-listings.md). Nothing here writes to SHEIN in Phase 1.
  sheinListings: (params = {}) => {
    const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== '' && v != null)).toString();
    return get(`/api/shein/listings${qs ? `?${qs}` : ''}`);
  },
  // "Rejected by SHEIN" (2026-11-17): our sends SHEIN refused, one row per shoe + the button that sends it again (DB only)
  sheinListingsRejected: (params = {}) => {
    const qs = new URLSearchParams(Object.entries({ rejected: 1, ...params }).filter(([, v]) => v !== '' && v != null)).toString();
    return get(`/api/shein/listings?${qs}`);
  },
  sheinListingProduct: (id) => get(`/api/shein/listings?product=${encodeURIComponent(id)}`),
  sheinListingPhotos: (id) => get(`/api/shein/listings?photos=${encodeURIComponent(id)}`),
  sheinListingProbe: () => get('/api/shein/listings?probe=1'),
  sheinModelFix: () => get('/api/shein/listings?modelFix=1'),
  // Bulk edit before publishing: the checklist + inputs of ≤ 100 products not on SHEIN (DB only).
  sheinPublishSetup: (ids) => get(`/api/shein/listings?publishSetup=${encodeURIComponent(ids.join(','))}`),
  sheinListingAction: (body) => post('/api/shein/listings', body),
  sheinListingJobs: (page = 1) => get(`/api/shein/listing-jobs?page=${page}`),
  sheinListingJob: (id, page = 1) => get(`/api/shein/listing-jobs?id=${encodeURIComponent(id)}&page=${page}`),
  sheinListingJobAll: (id) => get(`/api/shein/listing-jobs?id=${encodeURIComponent(id)}&all=1`),
  sheinSizeMaps: () => get('/api/shein/listing-maps?type=size'),
  sheinSizeMapSave: (body) => post('/api/shein/listing-maps?type=size', { action: 'set', ...body }),
  sheinSizeMapClear: (id) => post('/api/shein/listing-maps?type=size', { action: 'clear', id }),
  // Phase 4 (publish new products): SHEIN's rules as cached (refresh=1 re-reads: admin / Connect
  // integrations) and the person-set maps — category · attr · brand · box (DB only).
  sheinListingMeta: (params = {}) => get(`/api/shein/listing-meta?${new URLSearchParams(Object.entries(params).filter(([, v]) => v !== '' && v != null)).toString()}`),
  sheinPublishMaps: (type, params = {}) => get(`/api/shein/listing-maps?${new URLSearchParams({ type, ...params }).toString()}`),
  sheinPublishMapSave: (type, body) => post(`/api/shein/listing-maps?type=${encodeURIComponent(type)}`, body),
  // Phase 5 — the 4seller cut-over + go-live checklists (DB only; ticks: admin / Connect integrations).
  sheinCutover: () => get('/api/shein/listing-cutover'),
  sheinCutoverAction: (body) => post('/api/shein/listing-cutover', body),
  ebaySalesReport: (from, to) => get(`/api/ebay/sales-report?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`),
  ebayCouponCreate: (coupon) => post('/api/ebay/coupons', { action: 'create', coupon }),
  ebayCouponAction: (action, c) => post('/api/ebay/coupons', { action, promotionId: c.promotionId, code: c.couponCode, name: c.name }),
  presellListingsList: (params = {}) => get(`/api/presell-listings/list?${new URLSearchParams(Object.entries(params).filter(([, v]) => v != null && v !== '')).toString()}`),
  presellListingsAction: (body) => post('/api/presell-listings/action', body),
  presellListingsPrices: (body) => post('/api/presell-listings/prices', body),
  presellListingsSettings: () => get('/api/presell-listings/settings'),
  // Alias Cross-Listing (docs/context/alias-cross-listing.md)
  crossSearch: (q) => get(`/api/cross-listing/search?q=${encodeURIComponent(q)}`),
  crossPrices: (catalogId, sizes) => post('/api/cross-listing/prices', { catalogId, sizes }),
  crossCreate: (body) => post('/api/cross-listing/create', body),
  crossList: () => get('/api/cross-listing/list'),
  crossAction: (body) => post('/api/cross-listing/action', body),
  crossSettings: () => get('/api/cross-listing/settings'),
  crossSettingsSave: (body) => post('/api/cross-listing/settings', body),
  crossCompete: () => get('/api/cross-listing/compete'),
  crossCompeteSet: (body) => post('/api/cross-listing/compete', body),
  presellCompete: () => get('/api/presell-listings/compete'),
  presellFulfill: (params = {}) => get(`/api/presell-listings/fulfill?${new URLSearchParams(Object.entries(params).filter(([, v]) => v != null && v !== '')).toString()}`),
  presellFulfillSync: () => post('/api/presell-listings/fulfill', { action: 'sync' }),
  presellFulfillMark: (ids, step, on = true) => post('/api/presell-listings/fulfill', { action: 'mark', ids, step, on }),
  // Every shipping label of ONE platform in one PDF → { blob, filename, included, missing }.
  presellLabelsPdf: async (platform, ids, withDoc = null) => {
    const t = getToken();
    const res = await fetch('/api/presell-listings/labels', {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...(t ? { Authorization: `Bearer ${t}` } : {}) },
      body: JSON.stringify({ platform, ids, ...(withDoc ? { with: withDoc } : {}) }),
    });
    if (res.status === 401) { clearAuth(); const err = new Error('Session expired. Please sign in again.'); err.unauthorized = true; throw err; }
    if (!res.ok) {
      let msg = `Download failed (${res.status})`;
      try { const d = await res.json(); if (d.error) msg = d.error; } catch { /* not json */ }
      throw new Error(msg);
    }
    let missing = [];
    try { missing = JSON.parse(decodeURIComponent(res.headers.get('X-Labels-Missing') || '[]')); } catch { /* no list */ }
    const m = /filename="?([^"]+)"?/.exec(res.headers.get('Content-Disposition') || '');
    return { blob: await res.blob(), filename: m ? m[1] : `presell-labels-${platform}.pdf`, included: Number(res.headers.get('X-Labels-Included')) || 0, missing };
  },
  presellCompeteSet: (body) => post('/api/presell-listings/compete', body),
  setPresellListingsSettings: (body) => post('/api/presell-listings/settings', body),
  onlineOrderByTracking: (t) => get(`/api/online-orders/by-tracking?t=${encodeURIComponent(t)}`),
  platformQuotes: (skus, consigned = true) => get(`/api/ph/platform-quotes?skus=${encodeURIComponent(skus.join(','))}${consigned ? '' : '&consigned=0'}`),
  presetForShipment: ({ poId = null, supplier = '' } = {}) => get(`/api/payout/presets?for=shipment${poId ? `&po=${encodeURIComponent(poId)}` : ''}${supplier ? `&supplier=${encodeURIComponent(supplier)}` : ''}`),

  /* ---- Buying requests (docs/context/buy-cart.md) ----------------------------
     Money out, then inventory in. A buyer asks, staff approve, the gift card desk
     releases the cards, the receipt comes back and raises a purchase order, and an
     auditor closes it once all ten conditions are true.

     Note what is NOT here: there is no method that fetches a gift card code in bulk.
     Reading one is `cartGcReveal`, one card at a time, and the server writes an audit
     row before it answers. */
  cartList: (status, buyerId, view, sku) => {
    const q = new URLSearchParams();
    if (status) q.set('status', status);
    if (view) q.set('view', view);
    if (buyerId) q.set('buyer', String(buyerId));
    if (sku) q.set('sku', sku);
    return get(`/api/cart/list${q.toString() ? `?${q}` : ''}`);
  },
  cartGet: (id) => get(`/api/cart/get?id=${encodeURIComponent(id)}`),
  cartCreate: (payload) => post('/api/cart/create', payload),
  cartAddLine: (cartId, line) => post('/api/cart/line', { cartId, line }),
  // Every size of ONE shoe in one call — one line each, but ONE Telegram card for the shoe.
  cartAddLines: (cartId, lines) => post('/api/cart/line', { cartId, lines }),
  cartEditLine: (cartId, lineId, patch) => post('/api/cart/line', { cartId, lineId, patch }),
  cartRemoveLine: (cartId, lineId) => post('/api/cart/line', { cartId, lineId, remove: true }),
  // Not buying an approved pair (skip=true) / buying it after all (false).
  cartSkipLine: (cartId, lineId, skip) => post('/api/cart/line', { cartId, lineId, skip: !!skip }),
  // `size` / `shelfPrice` only when the buyer found a DIFFERENT size of the shoe.
  cartMoreOfLine: (cartId, lineId, more, extra = {}) => post('/api/cart/line', { cartId, lineId, more, ...extra }),
  // The cost stack an approver or an auditor states when the buyer's preset never had
  // one. Saving re-prices every line server-side and writes the diff into the trail.
  cartSetCosts: (cartId, stack) => post('/api/cart/costs', { cartId, stack }),
  cartSetMerchant: (cartId, merchant) => post('/api/cart/merchant', { cartId, merchant }),
  // Re-read the market for one requested pair and write the call that follows. Explicit
  // and named — never automatic, because it replaces the snapshot an approver judges on.
  cartPriceLine: (cartId, lineId) => post('/api/cart/price-line', { cartId, lineId }),
  // What we ALREADY hold of every shoe on the request — Shopify's live figure for the
  // pairs we have listed, plus our own units it cannot see. One press, every line.
  cartStock: (cartId) => post('/api/cart/stock', { cartId }),
  cartNotHere: (cartId) => post('/api/cart/not-here', { cartId }),
  // "Close the request": the buyer's list is complete. Same route as the old send.
  cartCloseList: (cartId, { declinePending = false } = {}) => post('/api/cart/submit', declinePending ? { cartId, declinePending: true } : { cartId }),
  cartReopenList: (cartId) => post('/api/cart/submit', { cartId, reopen: true }),
  // Approving CARRIES the quantity: the buyer reports what they found, and how many to
  // buy is the decision. `qty` is a { lineId: n } map; `qtyAll` covers an approve-all.
  cartDecide: (cartId, payload) => post('/api/cart/decide', { cartId, ...payload }),
  // How many of an APPROVED pair, after the cards are out. `expectQty` = the number on
  // screen (409 if it moved); `askCards` = ask the desk for the shortfall (true) or not (false).
  cartChangeQty: (cartId, lineId, qty, expectQty, askCards) =>
    post('/api/cart/line-qty', { cartId, lineId, qty, expectQty, ...(askCards == null ? {} : { askCards }) }),
  // "Ask for $X more" — DM the gift card desk for what the request is short now.
  cartAskCards: (cartId) => post('/api/cart/ask-cards', { cartId }),
  // A premium shoe's proposed tip: approve (optionally a different amount) or decline.
  cartTip: (cartId, sku, action, amount = null) => post('/api/cart/tip', { cartId, sku, action, amount }),
  cartAddGiftCard: (cartId, card) => post('/api/cart/gift-card', { cartId, card }),
  cartVoidGiftCard: (cartId, voidId, reason) => post('/api/cart/gift-card', { cartId, voidId, reason }),
  cartFund: (cartId) => post('/api/cart/gift-card', { cartId, fund: true }),
  cartGcReveal: (cartId, gcId) => post('/api/cart/gc-reveal', { cartId, gcId }),
  cartFileSign: (cartId, kind, contentType, sku) => post('/api/cart/file-sign', { cartId, kind, contentType, sku }),
  cartFileAttach: (payload) => post('/api/cart/file-attach', payload),
  // Removing a mis-uploaded file. The removal is recorded even though the file is not.
  cartFileDelete: (cartId, fileId) => post('/api/cart/file-delete', { cartId, fileId }),
  // Read an uploaded receipt with the vision model. Server-side: the key never reaches
  // the browser, and the image is pulled from our own bucket rather than posted twice.
  cartReceiptRead: (cartId, fileId) => post('/api/cart/receipt-read', { cartId, fileId }),
  cartReceiptUpcs: (cartId, rows) => post('/api/cart/receipt-upcs', { cartId, rows }),
  // Read card numbers / PINs / balances off an uploaded card image or PDF (review first).
  cartGiftCardRead: (cartId, fileId) => post('/api/cart/gift-card-read', { cartId, fileId }),
  cartCardReads: (cartId, action) => post('/api/cart/gift-card-reads', { cartId, action }),
  cartAddGiftCards: (cartId, cards) => post('/api/cart/gift-card', { cartId, cards }),
  // `auto` = the number was read off an uploaded receipt, not typed: an email with no lines on it is then not filed.
  cartReceiptEmail: (cartId, transactionId, { auto = false, from = '', to = '' } = {}) => post('/api/cart/receipt-email', { cartId, transactionId, ...(auto ? { auto: true } : {}), ...(from ? { from } : {}), ...(to ? { to } : {}) }),
  cartReceiptEmailFile: (cartId, fileId) => post('/api/cart/receipt-email', { cartId, fileId }),
  // The bytes are PROXIED — the bucket never serves a card photo or a receipt by URL,
  // so there is no `src` an <img> could point at. Both of these fetch WITH the session
  // token and hand back a blob; the viewer turns it into an object URL and revokes it
  // on close, which also means a card photo never lingers in the browser's HTTP cache
  // (the endpoint sends `no-store`, and an object URL isn't cached at all).
  cartFileBlob: (cartId, fileId, kind) =>
    downloadBlob(`/api/cart/file?cartId=${cartId}&fileId=${fileId}${kind ? `&kind=${kind}` : ''}`),
  // Every live card on the request as ONE PDF — balance, number, PIN and the card's own
  // picture, a page a card. The bulk form of cartGcReveal: the server logs it first.
  cartReceiptRemove: (cartId, lineIds, reason) => post('/api/cart/receipt-remove', { cartId, lineIds, reason }),
  cartReceiptRestore: (cartId, lineIds) => post('/api/cart/receipt-remove', { cartId, lineIds, restore: true }),
  cartGiftCardsPdf: (cartId) => downloadBlob(`/api/cart/gift-cards-pdf?cartId=${cartId}`),
  cartFileDownload: (cartId, fileId, kind) =>
    downloadBlob(`/api/cart/file?cartId=${cartId}&fileId=${fileId}&download=1${kind ? `&kind=${kind}` : ''}`),
  cartSaveReceipt: (cartId, lines, receiptTotal, subtotal = null, tax = null) =>
    post('/api/cart/receipt', { cartId, lines, receiptTotal, subtotal, tax }),
  cartRaisePo: (cartId, boxes) => post('/api/cart/raise-po', { cartId, boxes }),
  // Already shipped on the supplier's own order: link the request to it (or undo the link).
  cartLinkPoOptions: (cartId) => get(`/api/cart/link-po?cartId=${encodeURIComponent(cartId)}`),
  cartLinkPo: (cartId, poId) => post('/api/cart/link-po', { cartId, poId }),
  cartUnlinkPo: (cartId) => post('/api/cart/link-po', { cartId, unlink: true }),
  // Two sign-offs, not one: the money can be reconciled the day the receipt lands, the
  // goods only once the boxes are in the building. See api/cart/audit.js.
  cartAuditAddCard: (cartId, card) => post('/api/cart/audit-extras', { cartId, action: 'add_card', card }),
  cartAuditRemoveCard: (cartId, id, reason) => post('/api/cart/audit-extras', { cartId, action: 'remove_card', id, reason }),
  cartAuditNote: (cartId, note) => post('/api/cart/audit-extras', { cartId, action: 'note', note }),
  cartAudit: (cartId, cards) => post('/api/cart/audit', { cartId, scope: 'money', cards }),
  cartAuditGoods: (cartId, note) => post('/api/cart/audit', { cartId, scope: 'goods', note }),
  cartClose: (cartId) => post('/api/cart/close', { cartId }),
  // "Take it": claim / hand back the audit of a request so two auditors never work one.
  cartAuditTake: (cartId, action = 'take', takenAt) => post('/api/cart/audit-take', { cartId, action, takenAt }),
  cartCancel: (cartId, reason) => post('/api/cart/close', { cartId, cancel: true, reason }),
  cartDelete: (cartId, reason) => post('/api/cart/delete', { cartId, reason }),
  // A documented loss — its own ending, never a force-close wearing `closed`.
  cartWriteOff: (cartId, reason) => post('/api/cart/close', { cartId, writeOff: true, reason }),
  // Packing the receipt into boxes. A negative qty takes a pair back out of a box.
  cartPack: (cartId, poBoxId, sku, size, qty) => post('/api/cart/pack', { cartId, poBoxId, sku, size, qty }),
  cartTask: (cartId, task) => post('/api/cart/task', { cartId, task }),
  cartTaskPatch: (cartId, taskId, patch) => post('/api/cart/task', { cartId, taskId, patch }),
  cartTaskClose: (cartId, taskId, close) => post('/api/cart/task', { cartId, taskId, close }),
  cartFunding: (cartId, funding) => post('/api/cart/control', { cartId, funding }),
  cartCustody: (cartId, custody) => post('/api/cart/control', { cartId, custody }),
  cartComment: (cartId, body) => post('/api/cart/comment', { cartId, body }),
  // The app-wide advisor (components/Advisor.jsx). `context` is whatever screen the
  // asker is on; the server can also look things up for itself. 503 when no model key
  // is set — the panel retires itself rather than pretending it's there.
  advisorAsk: (messages, context) => post('/api/advisor/ask', { messages, context }),
  bulkStatus: (vins, status) => post('/api/items/bulk-status', { vins, status }),
  // Fire-and-forget: a scan that didn't land, and why. NEVER awaited by a scan path —
  // the audit trail must not be able to slow down the thing it is auditing.
  scanFailure: (payload) => post('/api/items/scan-failure', payload).catch(() => {}),
  scanOutToday: (all = false) => get(`/api/scan-out${all ? '?all=1' : ''}`),
  // `more` = { label } (the shipping label scanned before the pair) or { unit } (the order the packer picked).
  scanOut: (vin, more = {}) => post('/api/scan-out', { vin, ...more }),
  scanOutLabel: (label) => post('/api/scan-out', { label }),
  scanOutUndo: (id) => post('/api/scan-out', { undo: id }),
  // Move Shoe: carry a pair to another saved location (saved per scan, with Undo).
  moveShoeToday: (all = false) => get(`/api/move-shoe${all ? '?all=1' : ''}`),
  moveShoe: (vin, site) => post('/api/move-shoe', { vin, site }),
  moveShoeUndo: (id) => post('/api/move-shoe', { undo: id }),
  // Remove pairs outright (miscount fix). Archived to deleted_items first; the
  // server refuses sold/shipped and returns them as `blocked`.
  deleteItems: (vins, reason) => post('/api/items/delete', { vins, reason }),
  deletedItems: (q, from, to) => get(`/api/items/deleted?${new URLSearchParams(
    Object.entries({ q, from, to }).filter(([, v]) => v),
  )}`),
  // v5 — PH Team monthly grid
  phList: (from, to, kind) => get(`/api/ph/list?${new URLSearchParams({ ...(from ? { from } : {}), ...(to ? { to } : {}), ...(kind ? { kind } : {}) }).toString()}`),
  phUpdateMany: (vins, fields, baseEditedAt) => post('/api/ph/update', { vins, fields, baseEditedAt }),
  // Atomic multi-size group save — one entry per size, all-or-nothing (see phUpdateGroup).
  phUpdateGroup: (sizes, baseEditedAt) => post('/api/ph/update', { sizes, baseEditedAt }),
  phSetGoat: (vins, goatOnly) => post('/api/ph/set-goat', { vins, goatOnly }),
  // Waitlist (docs/context/waitlist.md): { action:'hold', vins, days, note } | { action:'release', vins }.
  phWaitlist: (body) => post('/api/ph/waitlist', body),
  // Pairs removed / not sellable AFTER they were listed (ph-report.md): still on a platform until delisted.
  phPulled: () => get('/api/ph/pulled'),
  phPulledDelisted: (vins) => post('/api/ph/pulled', { action: 'delisted', vins }),
  phWaitlistList: ({ from, to } = {}) => {
    const qs = new URLSearchParams();
    if (from) qs.set('from', from);
    if (to) qs.set('to', to);
    return get(`/api/ph/waitlist${qs.toString() ? `?${qs}` : ''}`);
  },
  phRefreshGi: (vins) => post('/api/ph/refresh-gi', { vins }),
  // Purchase Orders — supplier scan-out (Phase 1). PH creates the PO shell + labels;
  // supplier lists/opens their own, scans items under each label, ships per label.
  poSuppliers: () => get('/api/po/suppliers'),
  // Bulk on-behalf manifest import (a parsed supplier PDF) — staff only.
  poManifestImport: (poId, boxes) => post('/api/po/manifest-import', { poId, boxes }),
  poCreate: (payload) => post('/api/po/create', payload),
  poList: () => get('/api/po/list'),
  poGet: (id) => get(`/api/po/get?id=${encodeURIComponent(id)}`),
  poScan: (payload) => post('/api/po/scan', payload),
  // Whole-order manifest (Path C): add a line against the PO itself (no label).
  poScanOrder: (payload) => post('/api/po/scan-order', payload),
  poScanBulk: (payload) => post('/api/po/scan-bulk', payload),
  poLine: (lineId, patch) => post('/api/po/line', { lineId, ...patch }),
  // "Shelf price ea — all sizes": one price (null = clear) on every size of one SKU in the
  // whole-order list — same gate as poLine on one of those lines.
  poLinePrice: (poId, sku, unitCost) => post('/api/po/line-price', { poId, sku, unitCost }),
  // Remove several manifest lines at once — the same gate as one line's ✕, all or nothing.
  poLinesRemove: (lineIds) => post('/api/po/lines-remove', { lineIds }),
  // Empty-box orders: one carton size across many lines at once. The per-line edit is
  // still `poLine({ dimensions })` — this is the "they all ship in the same box" case.
  poLinesDimensions: (lineIds, dimensions) => post('/api/po/lines-dimensions', { lineIds, dimensions }),
  // Empty shoe boxes in stock: what we hold, and putting one onto a pair that needs it.
  boxStock: (q = {}) => get(`/api/items/box-stock?${new URLSearchParams(
    Object.entries(q).filter(([, v]) => v != null && v !== '')).toString()}`),
  boxesFitting: (q = {}) => get(`/api/items/use-box?${new URLSearchParams(
    Object.entries(q).filter(([, v]) => v != null && v !== '')).toString()}`),
  useBoxOnPair: (vin, boxId) => post('/api/items/use-box', { vin, boxId }),
  // Editing an order after it exists: its own details, and its labels. Only what's
  // passed is written — see api/po/update.js.
  poUpdate: (poId, patch) => post('/api/po/update', { poId, ...patch }),
  // T-1286: the supplier's total for the whole shipment ('' clears it).
  poLabelAdd: (poId, labels) => post('/api/po/label-add', { poId, labels }),
  // Manifest-first: the supplier declares BOXES (no tracking yet), asks for labels, and
  // PH assigns the courier's numbers onto those boxes afterwards.
  poBoxAdd: (poId, boxes, poStoreId = null) => post('/api/po/label-add', { poId, boxes, ...(poStoreId != null ? { poStoreId } : {}) }),
  // Store orders (docs/store-orders-plan.md): the store-by-store list, and everything else
  // about its stores (rename / remove / confirm / unlock / invoice_checked / assign_lines).
  poStoreList: (poId, stores) => post('/api/po/store-list', { poId, stores }),
  poStore: (poId, action, extra = {}) => post('/api/po/store', { poId, action, ...extra }),
  poStoreTracking: (boxId, trackingNumber, carrierKey) => post('/api/po/store-tracking', { boxId, trackingNumber, carrierKey }),
  poTieBox: (poId, batchBoxId, poBoxId) => post('/api/po/tie-box', { poId, batchBoxId, poBoxId }),
  poFillCostsPreview: (poId) => get(`/api/po/fill-costs?poId=${encodeURIComponent(poId)}`),
  poFillCosts: (poId) => post('/api/po/fill-costs', { poId, apply: true }),
  // Store orders: the audit (docs/store-orders-plan.md §4.6) and receipts.
  poAudit: (poId) => get(`/api/po/audit?poId=${encodeURIComponent(poId)}`),
  poAuditAct: (poId, action, extra = {}) => post('/api/po/audit', { poId, action, ...extra }),
  poReceiptSign: (poId, storeId, contentType) => post('/api/po/receipt-sign', { poId, storeId, contentType }),
  poReceiptAttach: (payload) => post('/api/po/receipt-attach', payload),
  poReceiptRead: (poId, receiptId) => post('/api/po/receipt-read', { poId, receiptId }),
  poReceiptEmails: (poId, total) => get(`/api/po/receipt-emails?poId=${encodeURIComponent(poId)}${total != null ? `&total=${encodeURIComponent(total)}` : ''}`),
  // Proxied with the session token, like the buying request's files (no public URL).
  poReceiptBlob: (poId, receiptId) => downloadBlob(`/api/po/receipt-file?poId=${encodeURIComponent(poId)}&receiptId=${encodeURIComponent(receiptId)}`),
  poRequestLabels: (poId, requested = true) => post('/api/po/request-labels', { poId, requested }),
  // Pre-sell: shipments sold before they landed. Not listed until released.
  presellList: (batchId) => get(`/api/presell/list${batchId ? `?batchId=${batchId}` : ''}`),
  presellMarkSold: (payload) => post('/api/presell/mark-sold', payload),
  // Free held pairs: the whole shipment, or one shoe of it (`sku`, optionally one
  // `size`). `reason: 'not_presell'` says it was marked in error rather than fulfilled.
  presellRelease: (batchId, opts = {}) => post('/api/presell/release', { batchId, ...opts }),
  // The mirror: put a shoe BACK on hold, and the shipment's shoes to choose from.
  presellShoes: (batchId) => get(`/api/presell/hold?batchId=${batchId}`),
  presellHold: (batchId, sku) => post('/api/presell/hold', { batchId, sku }),
  // Put a 1ID on a pre-sell pair received without one. 'scan' = a pre-printed sticker onto
  // one pair; 'labels' = the row's bare pairs, to print (changes nothing); 'labelled' =
  // "those labels are on the pairs" (clears the flag for the vins that were printed).
  presellSticker: (batchId, sku, size, action, extra = {}) => post('/api/presell/sticker', { batchId, sku, size, action, ...extra }),
  poAssignLabels: (poId, assignments) => post('/api/po/assign-labels', { poId, assignments }),
  poLabelUpdate: (boxId, patch) => post('/api/po/label-update', { boxId, ...patch }),
  poLabelRemove: (boxId, confirm) => post('/api/po/label-remove', { boxId, confirm }),
  // Labels removed from an order, and putting one back. `target` is { archiveId } for a
  // label removed since removals were archived (comes back whole), or { boxNumber,
  // tracking } for an older one (the label only — its contents were not kept).
  poRemovedLabels: (poId) => get(`/api/po/label-restore?poId=${encodeURIComponent(poId)}`),
  poLabelRestore: (poId, target) => post('/api/po/label-restore', { poId, ...target }),
  // A label the warehouse already counted stock into can only be MOVED, never deleted:
  // pass an existing targetPoId, or newPo to raise one for it.
  poLabelMove: (boxId, target) => post('/api/po/label-move', { boxId, ...target }),
  poCloseBox: (poBoxId) => post('/api/po/close-box', { poBoxId }),
  poReopenBox: (poBoxId) => post('/api/po/reopen-box', { poBoxId }),
  poShip: (poBoxId) => post('/api/po/ship', { poBoxId }),
  poDropoffSign: (poId, contentType) => post('/api/po/dropoff', { poId, action: 'sign', contentType }),
  poDropoffAttach: (payload) => post('/api/po/dropoff', { ...payload, action: 'attach' }),
  poDropoffMove: (poId, id, kind) => post('/api/po/dropoff', { poId, action: 'move', id, kind }),
  poDropoffDelete: (poId, id) => post('/api/po/dropoff', { poId, action: 'delete', id }),
  poDropoffFile: (id, download = false) => downloadBlob(`/api/po/dropoff?id=${encodeURIComponent(id)}${download ? '&download=1' : ''}`),
  // Phase 2 — receive a shipment against a PO (warehouse side).
  poOpen: () => get('/api/po/open'),
  poLookup: (q) => get(`/api/po/lookup?q=${encodeURIComponent(q)}`),
  // Phase 3 — reconciliation (received vs expected).
  poReconcileList: () => get('/api/po/reconcile-list'),
  poReconciliation: (poId) => get(`/api/po/reconciliation?poId=${encodeURIComponent(poId)}`),
  poReconcile: (poId) => post('/api/po/reconcile', { poId }),
  poClose: (poId) => post('/api/po/close', { poId }),
  // Archive is reversible: its own list (loaded only when the tab is opened) + undo.
  // Repair path for an order opened after the warehouse had already started scanning:
  // attach that batch to the order (see docs/context/purchase-orders.md).
  poLinkCandidates: (poId, batchId) => get(`/api/po/link-candidates?poId=${encodeURIComponent(poId)}`
    + (batchId ? `&batchId=${encodeURIComponent(batchId)}` : '')),
  poLinkBatch: (payload) => post('/api/po/link-batch', payload),
  // The same repair from the Batch page: which orders could this shipment belong to?
  batchPoCandidates: (batchId) => get(`/api/batches/po-candidates?batchId=${encodeURIComponent(batchId)}`),
  // A parcel from an online store is not a purchase order: tie the batch to its online
  // order instead (orderId null = remove the link).
  batchOnlineCandidates: (batchId, q = '') => get(`/api/batches/online-candidates?batchId=${encodeURIComponent(batchId)}${q ? `&q=${encodeURIComponent(q)}` : ''}`),
  batchLinkOnlineOrder: (batchId, orderId) => post('/api/batches/link-online-order', { batchId, orderId }),
  poUnlinkBatch: (poId, batchId) => post('/api/po/unlink-batch', { poId, batchId }),
  poDelete: (poId, confirm, reason) => post('/api/po/delete', { poId, confirm, reason }),
  poDeletedList: () => get('/api/po/deleted'),
  poDeletedGet: (id) => get(`/api/po/deleted?id=${encodeURIComponent(id)}`),
  poDeletedLabels: (id) => downloadBlob(`/api/po/deleted?id=${encodeURIComponent(id)}&labels=1`),
  poDeletedRestore: (id) => post('/api/po/deleted', { id, restore: true }),

  // The courier's labels PDF: uploaded straight to R2, then downloaded back through the
  // server (never a public URL — these carry an address and a live barcode).
  poLabelsSign: (poId) => post('/api/po/labels-sign', { poId }),
  poLabelsAttach: (payload) => post('/api/po/labels-attach', payload),
  // An order holds several labels PDFs (labels arrive in parts): no box/file = every label
  // on the order as one PDF; fileId = one uploaded file; poBoxId = one label's pages.
  poLabelDownload: (poId, poBoxId, fileId) => downloadBlob(`/api/po/label-download?poId=${encodeURIComponent(poId)}`
    + (poBoxId ? `&poBoxId=${encodeURIComponent(poBoxId)}` : '')
    + (fileId ? `&fileId=${encodeURIComponent(fileId)}` : '')),
  poLabelsRemove: (poId, fileId) => post('/api/po/labels-remove', { poId, fileId }),

  poArchived: () => get('/api/po/archived'),
  poUnarchive: (poId) => post('/api/po/unarchive', { poId }),
  // Discrepancy resolution: one step per call (all reversible via `undo`), plus the
  // internal thread. Both ride along on poReconciliation() when a PO is opened.
  poResolutionStep: (payload) => post('/api/po/resolution', payload),
  poComment: (poId, body) => post('/api/po/comment', { poId, body }),
  // Reconciliation note — one editable field per PO, saved at any status. Blank clears it.
  poSaveNote: (poId, note) => post('/api/po/note', { poId, note }),
  // Phase 4 — shipment tracking (17TRACK). Pull the latest status for a PO's labels.
  // Omit poBoxId to refresh every label on the PO; pass it to refresh just one (saves credits).
  poTrackRefresh: (poId, poBoxId) => post('/api/po/track-refresh', poBoxId != null ? { poId, poBoxId } : { poId }),
  // PH edit locks (presence)
  lockList: () => get('/api/ph/locks'),
  lockClaim: (vins, holderId) => post('/api/ph/locks', { action: 'claim', vins, holderId }),
  lockHeartbeat: (vins, holderId) => post('/api/ph/locks', { action: 'heartbeat', vins, holderId }),
  lockRelease: (vins, holderId) => post('/api/ph/locks', { action: 'release', vins, holderId }),
};
