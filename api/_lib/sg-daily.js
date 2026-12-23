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
import { sgDailyRows, sgDailySheets, sgDailySummary, shoeKey, defaultFrom, estInput, LOOKBACK_DAYS } from '../../src/lib/sgDaily.js';
import { buildXlsxBook, XLSX_MIME } from '../../src/lib/xlsx.js';
import { estToday, PH_DATETIME } from '../../src/lib/format.js';

export const SETTINGS_KEY = 'sg_daily';
export const LAST_KEY = 'sg_daily_last';
const DAY_KEY = 'sg_daily_day';
const DEFAULTS = { on: false, chatId: '', hour: 7 };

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

/** The checklist for a window. `from` / `to` are instants (ISO). */
export async function buildSgDaily({ from, to, io = { read: readSgDaily } }) {
  const d = await io.read({ from, to, lookbackDays: LOOKBACK_DAYS });
  // One count per shoe + size: an active listing before an archived one, then the larger count.
  const stock = new Map();
  for (const v of [...d.stock].sort((a, b) => (a.status === 'ACTIVE' ? 0 : 1) - (b.status === 'ACTIVE' ? 0 : 1) || (b.qty ?? -1e9) - (a.qty ?? -1e9))) {
    const k = shoeKey(v.style, v.size);
    if (!stock.has(k)) stock.set(k, { qty: v.qty, sku: v.sku });
  }
  const log = new Map();
  for (const e of d.log) { if (!log.has(e.sku)) log.set(e.sku, []); log.get(e.sku).push({ at: e.at, available: e.available }); }
  const ours = new Map();
  for (const r of d.ours) { const k = shoeKey(r.k, r.size); ours.set(k, (ours.get(k) || 0) + r.n); }
  const out = sgDailyRows({ sgOrders: d.sg, others: d.others, stock, log, ours });
  return { ...out, from, to, logSince: d.logSince || null };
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
  const from = last?.to || defaultFrom(now);
  const to = now.toISOString();
  const data = await buildSgDaily({ from, to, io: io.read ? { read: io.read } : undefined });
  const lines = [
    { b: 'Stadium Goods check' },
    `Orders that came in from ${when(from)} to ${when(to)}.`,
    sgDailySummary(data.counts),
    ...(data.counts.hold ? ['Take the HOLD orders out of the batch before the labels go to the warehouse.'] : []),
  ];
  await (io.send || sendChatDocument)(settings.chatId, { lines, filename: sgFileName(to), content: sgWorkbook(data, to), type: XLSX_MIME });
  await (io.remember || ((v) => setSetting(LAST_KEY, JSON.stringify(v), by)))({ from, to, at: to, by, counts: data.counts });
  return { sent: true, counts: data.counts, from, to };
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
