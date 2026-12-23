// Stadium Goods daily check — the server side (docs/context/sg-daily.md).
//
// Builds the checklist from OUR OWN tables (no Shopify call): the order index (every Shopify
// order with its platform, shoe, size and time — kept by a 5-minute sync and the order
// webhooks), our copy of Shopify's stock, the stock counts the inventory webhook reported, and
// our pairs. Read-only: nothing is changed on Shopify, and nothing is sent to Stadium Goods.
//
// The daily file: once a day from the saved hour (EST), to the Telegram chat saved on the
// page — production only, and only when a chat is saved and the switch is on. Each file starts
// where the last one ended, so no order is skipped or listed twice.
import { getSetting, getSettingRow, setSetting, setSettingIf, readSgDaily, pruneShopifyStockLog } from './db.js';
import { sendChatDocument } from './telegram.js';
import { sgDailyRows, sgDailySheets, sgDailySummary, shoeKey, defaultFrom, estInput, totalCounts, LOOKBACK_DAYS } from '../../src/lib/sgDaily.js';
import { buildXlsxBook, XLSX_MIME } from '../../src/lib/xlsx.js';
import { estToday, PH_DATETIME } from '../../src/lib/format.js';

export const SETTINGS_KEY = 'sg_daily';
export const LAST_KEY = 'sg_daily_last';
const DAY_KEY = 'sg_daily_day';
const DEFAULTS = { on: false, chatId: '', hour: 7 };
// How far before the last file's end the next one reads again (see sendSgDaily).
export const OVERLAP_MS = 2 * 3600_000;

export async function readSgSettings() {
  let s = {};
  try { s = JSON.parse((await getSetting(SETTINGS_KEY)) || '{}') || {}; } catch { s = {}; }
  const hour = Number(s.hour);
  return { on: s.on === true, chatId: /^-?\d{5,20}$/.test(String(s.chatId || '')) ? String(s.chatId) : '', hour: Number.isInteger(hour) && hour >= 0 && hour <= 23 ? hour : DEFAULTS.hour };
}
export async function saveSgSettings(next, by) {
  const cur = await readSgSettings();
  const out = { ...cur };
  if (typeof next.on === 'boolean') out.on = next.on;
  if (next.chatId != null) {
    const c = String(next.chatId).trim();
    if (c && !/^-?\d{5,20}$/.test(c)) return { error: 'The Telegram chat id is a number, for example -1001234567890.' };
    out.chatId = c;
  }
  if (next.hour != null) {
    const h = Number(next.hour);
    if (!Number.isInteger(h) || h < 0 || h > 23) return { error: 'The hour is a whole number from 0 to 23 (EST).' };
    out.hour = h;
  }
  if (out.on && !out.chatId) return { error: 'Save a Telegram chat id before you switch the daily file on.' };
  await setSetting(SETTINGS_KEY, JSON.stringify(out), by);
  return { settings: out };
}
export async function readSgLast() {
  try { const l = JSON.parse((await getSetting(LAST_KEY)) || 'null'); return l && l.to ? l : null; } catch { return null; }
}

/**
 * The checklist for a window. `from` / `to` are instants (ISO). `skip` = Stadium Goods order
 * names an earlier file already listed (the daily file reads a little before where the last
 * one ended, so an order our copy heard of late is not lost — and is not listed twice).
 */
export async function buildSgDaily({ from, to, skip = null, io = { read: readSgDaily } }) {
  const d = await io.read({ from, to, lookbackDays: LOOKBACK_DAYS });
  // One count per shoe + size. Two live listings of one size (it happens) are ONE stock to us:
  // their counts are added and both their histories are read. Archived listings only count when
  // nothing is live.
  const stock = new Map();
  const live = d.stock.filter((v) => v.status === 'ACTIVE');
  for (const v of (live.length ? d.stock.filter((x) => x.status === 'ACTIVE' || !live.some((a) => shoeKey(a.style, a.size) === shoeKey(x.style, x.size))) : d.stock)) {
    const k = shoeKey(v.style, v.size);
    const cur = stock.get(k);
    if (!cur) stock.set(k, { qty: v.qty, skus: v.sku ? [v.sku] : [] });
    else { cur.qty = cur.qty == null && v.qty == null ? null : (cur.qty || 0) + (v.qty || 0); if (v.sku && !cur.skus.includes(v.sku)) cur.skus.push(v.sku); }
  }
  // A size that is no longer on Shopify (deleted after it sold out) has no count NOW, but its
  // history is still in the log: `gone` says which of the log's SKUs were that shoe + size.
  for (const g of d.gone || []) {
    const k = shoeKey(g.style_key, g.size);
    const cur = stock.get(k);
    if (!cur) stock.set(k, { qty: null, skus: [g.sku], gone: true });
    else if (!cur.skus.includes(g.sku)) cur.skus.push(g.sku);      // a deleted twin of a live listing: its last count still adds in
  }
  // A size's history is ONE series: every listing of the size and every location, in time order,
  // each message replacing that listing + location's latest count; the total is their sum. (Two
  // live listings with a pair each: one going to zero leaves the size at one, not at zero.)
  const log = new Map();
  for (const [k, st] of stock) {
    if (!st.skus.length) continue;
    // A count belongs to the shoe + size it was RECORDED for: a SKU used for another shoe or size
    // later (or earlier) does not lend that one's counts. A row with no shoe on it (the SKU was
    // unknown to us when it arrived) goes by its SKU alone.
    const entries = d.log.filter((e) => st.skus.includes(e.sku) && (e.style_key == null || shoeKey(e.style_key, e.size) === k)).map((e) => ({ at: e.at, available: e.available, location_id: `${e.sku}|${e.location_id ?? ''}` }))
      .sort((a, b) => new Date(a.at) - new Date(b.at));
    const series = `size:${k}`;
    log.set(series, totalCounts(entries));
    st.skus = [series];
  }
  const ours = new Map();
  for (const r of d.ours) { const k = shoeKey(r.k, r.size); ours.set(k, (ours.get(k) || 0) + r.n); }
  const sgOrders = skip ? d.sg.filter((o) => !skip.has(o.name)) : d.sg;
  const out = sgDailyRows({ sgOrders, others: d.others, stock, log, ours });
  return { ...out, from, to, logSince: d.logSince || null, listed: sgOrders.map((o) => ({ name: o.name, at: o.ordered_at })) };
}

export const sgFileName = (to) => `Stadium-Goods-check-${estInput(to).replace('T', '-').replace(':', '')}-EST.xlsx`;
export function sgWorkbook(data, made) {
  return buildXlsxBook(sgDailySheets(data, { from: data.from, to: data.to, made, logSince: data.logSince }));
}

const when = (v) => `${PH_DATETIME.format(new Date(v))} EST`;
/** Build the file for "since the last one" and send it to the saved chat. */
export async function sendSgDaily({ now = new Date(), by = 'auto', io = {} } = {}) {
  const settings = await (io.settings || readSgSettings)();
  if (!settings.chatId) return { sent: false, why: 'No Telegram chat is saved for the Stadium Goods file.' };
  const last = await (io.last || readSgLast)();
  const to = now.toISOString();
  // Where the last file ended — read again from OVERLAP before that, less the orders it listed:
  // our copy of the orders runs up to five minutes behind Shopify, and an order that reached it
  // after the last file was made would otherwise fall between two files.
  const start = last?.to || defaultFrom(now);
  const from = last?.to ? new Date(new Date(last.to).getTime() - OVERLAP_MS).toISOString() : start;
  const skip = new Set((last?.seen || []).map((x) => x.name));
  const data = await buildSgDaily({ from, to, skip, io: io.read ? { read: io.read } : undefined });
  data.from = start;                                   // what the file says it covers
  const lines = [
    { b: 'Stadium Goods check' },
    `Orders that came in from ${when(start)} to ${when(to)}.`,
    sgDailySummary(data.counts),
    ...(data.counts.hold ? ['Take the HOLD orders out of the batch before the labels go to the warehouse.'] : []),
  ];
  await (io.send || sendChatDocument)(settings.chatId, { lines, filename: sgFileName(to), content: sgWorkbook(data, to), type: XLSX_MIME });
  // Remembered for the next file: every order listed in this one or the last that is young
  // enough to be read again.
  const young = (x) => new Date(x.at).getTime() >= now.getTime() - OVERLAP_MS;
  const seen = [...(last?.seen || []).filter(young), ...data.listed.filter(young)];
  await (io.remember || ((v) => setSetting(LAST_KEY, JSON.stringify(v), by)))({ from: start, to, at: to, by, counts: data.counts, seen });
  return { sent: true, counts: data.counts, from: start, to };
}

// ── The worker ──
const estHour = (d = new Date()) => Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' }).format(d));
export function sgDailyWorkerEnabled(env = process.env) {
  const flag = String(env.SG_DAILY_WORKER || '').trim().toLowerCase();
  if (flag === 'on') return true;
  if (flag === 'off') return false;
  return String(env.RAILWAY_ENVIRONMENT_NAME || '').trim().toLowerCase() === 'production';
}
/** One daily file per EST day, however many instances: the day is taken in one conditional write. */
export async function sgDailyTick(now = new Date()) {
  const settings = await readSgSettings();
  if (!settings.on || !settings.chatId || estHour(now) < settings.hour) return { sent: false };
  const day = estToday();
  const row = await getSettingRow(DAY_KEY);
  if (row?.value && row.value >= day) return { sent: false };
  if (!(await setSettingIf(DAY_KEY, day, row ? row.value : null, 'sg-daily'))) return { sent: false };
  try { return await sendSgDaily({ now }); } catch (e) {
    // A refused send gives the day back, so the next tick tries again; a timeout does not (it may have arrived).
    if (e && (e.notSent === true || Number.isInteger(e.status))) await setSettingIf(DAY_KEY, row ? row.value : '', day, 'sg-daily').catch(() => {});
    throw e;
  }
}
let started = false;
export function startSgDailyWorker() {
  if (started) return;
  if (!sgDailyWorkerEnabled()) { console.log('[sg-daily-worker] off (production only; SG_DAILY_WORKER=on to force)'); return; }
  started = true;
  let busy = false; let pruned = 0;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      await sgDailyTick();
      if (Date.now() - pruned > 24 * 3600_000) { pruned = Date.now(); await pruneShopifyStockLog().catch((e) => console.error('[sg-daily-worker] prune:', e.message)); }
    } catch (e) { console.error('[sg-daily-worker]', e.message); } finally { busy = false; }
  };
  setTimeout(tick, 45_000).unref?.();
  setInterval(tick, 5 * 60_000).unref?.();
  console.log('[sg-daily-worker] on — the Stadium Goods file once a day, from the saved hour (EST), when a chat is saved and the switch is on');
}
