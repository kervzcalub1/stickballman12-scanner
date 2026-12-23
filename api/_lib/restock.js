// Restock — the server job (docs/context/restock.md).
//
// One run = read Shopify's sales for the window (every channel lands there), Shopify's stock
// per size (our copy, kept fresh by webhooks), and from our own database the pairs Shopify
// cannot see yet, the pairs on orders, and the pairs approved to buy → src/lib/restock.js
// works out each shoe → the list is saved whole in `restock_rows`. The page only reads that
// table, so closing the tab never stops anything, and a run started by the worker or by the
// Refresh button is the same run.
//
// The Telegram half: a good seller that has JUST sold out is posted to the restock group at
// once; everything low or out goes in one list a day. `restock_alerted` remembers what the
// group was told, so a shoe is news once per sellout and not every 30 minutes.
import { randomUUID } from 'node:crypto';
import {
  getSetting, getSettingRow, setSetting, setSettingIf,
  restockVariants, restockNotListed, restockPresell, restockIncoming, restockApproved, saveRestockRows, setRestockRun, withRestockAlertLock,
  readRestockJobs, readRestockView, listRestockAlerted, upsertRestockAlerted, pruneRestockAlerted, forgetRestockAlerted, clearRestockSoldOut, claimRestockSoldOut,
  claimRestockLow, clearRestockLow, logRestockAlerts, listRestockAlertEvents,
} from './db.js';
import { shopifyConfigured, shopifySales } from './shopify.js';
import { runRestockWindows, restockWindowsDue } from './restock-windows.js';
import { lastShopifyCheck } from './listings-watch.js';
import { sendToChat, sendToChatLazy, sendChatDocument, sendAndPin } from './telegram.js';
import { buildRestock, netSupply, needsRestock, restockSettings, exactSettings, soldOutMessage, lowMessage, dailyMessage, styleKey, fastSellerSheets, reportCaption, reportMemo, cleanMemo, alertedToday, introMessage } from '../../src/lib/restock.js';
import { buildXlsxBook, XLSX_MIME } from '../../src/lib/xlsx.js';
import { estToday, estDate, PH_DATETIME } from '../../src/lib/format.js';

export const SETTINGS_KEY = 'restock_settings';
export const CHAT_KEY = 'restock_chat_id';
export const RUN_KEY = 'restock_run';
const SEEDED_KEY = 'restock_alert_seeded';
const LOW_SEEDED_KEY = 'restock_low_seeded';   // set once the shoes already low at go-live were recorded quietly
const DAILY_KEY = 'restock_daily_day';
const REPORT_DAY_KEY = 'restock_report_day';     // the EST day the evening report was last sent
export const REPORT_LAST_KEY = 'restock_report_last';   // what that report said to restock (reportMemo)
const STALE_MS = 10 * 60 * 1000;

/**
 * The numbers the NEXT run will use. Never saved = the starting numbers. A read that FAILS,
 * or a saved value that cannot be parsed, throws: "we could not read what the owner chose"
 * must stop the run, not quietly put the starting numbers back.
 */
export async function readRestockSettings() {
  const raw = await getSetting(SETTINGS_KEY);
  if (raw == null || raw === '') return restockSettings(null);
  return restockSettings(JSON.parse(raw));
}
/**
 * The group the alerts post to: the one saved on the page, and nothing else. No env
 * fallback, and a failed read THROWS — "we could not read the setting" must never turn into
 * a post to some other group.
 */
export async function restockChatId() {
  return String((await getSetting(CHAT_KEY)) || '').trim() || null;
}
/**
 * A saved list's note → the window and numbers its rows were worked out with, EXACTLY as
 * recorded. null when there is no note, or any of the three is missing or not one we support
 * — then nothing may be labelled with a window at all. Nothing is repaired here: a note that
 * says 45 days is not turned into 30.
 */
export function snapshotOf(note) {
  if (!note || typeof note !== 'object') return null;
  const exact = exactSettings(note);
  return exact ? { ...note, ...exact } : null;
}
/**
 * Is our copy of Shopify's stock a COMPLETE one? Restock reads "sold, and not in the copy"
 * as sold out, which is only true of a copy that holds every listing. A copy with rows in it
 * can still be partial: a webhook writes one product before the first full read has run, and
 * a full read Shopify cut short writes what it got. Complete = a full read finished and was
 * not cut short (`done`, not truncated), or such a one finished before the read now running /
 * the read that just failed (listings-watch carries its `truncated` along for this).
 * POSITIVE evidence only: a record from before those flags existed does not say whether its
 * last read was whole, so it does not count — the next finished read (≤ 30 min in
 * production) settles it.
 */
export function stockCopyComplete(check) {
  if (!check || typeof check !== 'object') return false;
  if (check.state === 'done') return check.truncated === false;
  if (check.state === 'running') return !!check.prev?.at && check.prev.truncated === false;
  if (check.state === 'failed') return !!check.lastGood && check.lastGoodTruncated === false;
  return false;
}
export async function readRestockRun() {
  try { return JSON.parse((await getSetting(RUN_KEY)) || 'null'); } catch { return null; }
}
export const restockRunning = (s) => s?.state === 'running' && Date.now() - Date.parse(s.startedAt) < STALE_MS;

const pageUrl = () => {
  const base = String(process.env.APP_BASE_URL || '').trim().replace(/\/+$/, '');
  return /^https:\/\//.test(base) ? `${base}/restock` : null;
};
const devTag = (lines) => (process.env.APP_ENV === 'dev' && lines[0]?.b ? [{ ...lines[0], b: `[dev] ${lines[0].b}` }, ...lines.slice(1)] : lines);

let inFlight = null;
/**
 * Work the list out again. One at a time in this process; a second caller gets the run that
 * is already going. `io` lets a test stand in for Shopify and the database.
 * @returns {Promise<{ok: true, shoes: number, jobs: number} | {error: string}>}
 */
export function runRestock({ by = 'auto', io = null, fresh = false } = {}) {
  // `fresh` (the settings just changed): a run already going read the OLD numbers, so
  // another one follows it.
  if (inFlight) return fresh ? inFlight.then(() => runRestock({ by, io })) : inFlight;
  inFlight = compute({ by, io: io || LIVE_IO }).finally(() => { inFlight = null; });
  return inFlight;
}

const LIVE_IO = {
  configured: shopifyConfigured, sales: shopifySales, settings: readRestockSettings, stockCheck: lastShopifyCheck,
  variants: restockVariants, notListed: restockNotListed, presell: restockPresell, incoming: restockIncoming, approved: restockApproved,
  save: saveRestockRows,
  // Never older news over newer: see setRestockRun.
  state: (o, by) => setRestockRun(o, by).catch(() => {}),
};

async function compute({ by, io }) {
  const startedAt = new Date().toISOString();
  // This run's id: on every row it saves, in the list's note, and in its status — so the list
  // and the status are ordered the same way (start time, then this) and always name one run.
  const runId = randomUUID();
  let cfg = null;
  const put = (o) => io.state({ by, startedAt, runId, ...(cfg || {}), ...o }, by);
  const fail = async (error) => { await put({ state: 'error', error, finishedAt: new Date().toISOString() }); return { error }; };
  try {
    try { cfg = await io.settings(); } catch (e) {
      console.error('[restock] settings:', e.message);
      return await fail('The restock settings could not be read, so the list was not worked out again. The last good list was kept.');
    }
    await put({ state: 'running' });
    if (!io.configured()) return await fail('Shopify isn’t set up on this server, so sales and stock cannot be read.');
    // With a partial copy every shoe missing from it would read as sold out.
    if (!stockCopyComplete(await io.stockCheck())) return await fail('Our copy of Shopify’s stock has not finished a full read yet, so a shoe missing from it cannot be called sold out. Open Shopify Listings, press Re-read, then Refresh here.');
    const [sales, variants, notListed, presellRows, incomingRaw, approved] = await Promise.all([
      io.sales({ days: cfg.windowDays }), io.variants(), io.notListed(), io.presell(), io.incoming(), io.approved(),
    ]);
    if (!sales || sales.error) return await fail(sales?.error === 'not permitted' ? 'Shopify refused the sales read: the app needs the read_orders scope.' : (sales?.error || 'Shopify sales could not be read.'));
    // Shopify answered, but a page of the window could not be read (a 200 with no orders list):
    // the reader stops there and what it has is PART of the sales. "No sales" and "could not
    // read the sales" must not look the same to a job that replaces the list.
    if (!sales.truncated && sales.complete !== true) return await fail('Shopify’s answer for the sales could not be read to the end, so the sales are incomplete. The last good list was kept — press Refresh again in a few minutes.');
    if (!variants.length) return await fail('Our copy of Shopify’s stock is empty, so nothing can be compared. Open Shopify Listings and press Re-read.');
    // Shopify stopped before the end of the window (its 15,000-order stop). A list made from
    // part of the sales would drop every shoe that only sold in the missing days — and the
    // alert history with it. Keep the last good list and say so.
    if (sales.truncated) return await fail(`Shopify has more orders in ${cfg.windowDays} days than one run reads, so the sales are incomplete. The last good list was kept — choose a shorter sales window in Settings.`);
    // A pair pre-listed against an order still on its way is ONE pair, not two.
    const { incoming, presell, aliases } = netSupply(incomingRaw, presellRows);
    // Every shoe that sold OR is listed is kept, so a search or a scan finds any shoe we
    // carry; only a good seller that is low or out is a job.
    const rows = buildRestock({ variants, sales: sales.styles || [], notListed, presell, incoming, approved, aliases, settings: cfg });
    const jobs = rows.filter(needsRestock).length;
    const counts = { shoes: rows.length, jobs, orders: sales.orders, units: sales.units, unmatched: sales.unmatched_units };
    const saved = await io.save(rows, startedAt, { ...cfg, ...counts, by, gen: runId });
    // A run that started after this one has already saved its list (the settings changed, or
    // another instance was quicker). Its list stands, and so does its run state: say nothing.
    if (saved?.superseded) return { superseded: true };
    await put({ state: 'done', finishedAt: new Date().toISOString(), ...counts });
    return { ok: true, shoes: rows.length, jobs };
  } catch (e) {
    console.error('[restock]', e.message);
    return fail('The restock list could not be worked out. Try again in a minute.');
  }
}

const worse = { sold_out: 0, low: 1, sizes_out: 2, ok: 3 };
/** Is this shoe news for the daily list, against the LAST DAILY LIST it was on? */
export function isNewForDaily(row, known) {
  if (!known || !known.daily_at) return true;
  if (worse[row.state] < (worse[known.daily_state] ?? 3)) return true;
  const seen = new Set(known.sizes_out || []);
  return (row.sizes_out || []).some((s) => !seen.has(s));
}

// What the group was sent (or may have been: a timeout), for the night report's "Alerted today".
// A record only — failing to write it never fails the pass.
const logSent = async (io, kind, rows) => { if (!io.logSent) return; try { await io.logSent(kind, rows); } catch (e) { console.error('[restock] alert log:', e.message); } };

// A send that Telegram ANSWERED with a refusal (it has a status), or that was never tried
// (no group saved, or the group could not be looked up — `notSent`), definitely did not reach
// the group: its claim can be given back.
// Anything else — a timeout, a dropped connection — may have been delivered with only the
// answer lost; giving the claim back there is how the group gets the same message twice.
const definitelyNotSent = (e) => !!e && (e.notSent === true || Number.isInteger(e.status));

/**
 * After a good run: post what just sold out, keep `restock_alerted` in step, and (once a
 * day, from `dailyHour` EST) post the whole list. Sends only when a chat is set — but the
 * record is kept either way, so setting a chat later does not release a backlog.
 *
 * ONE pass at a time across every server instance (io.lock — a Postgres session advisory
 * lock with no lease to run out, see withRestockAlertLock). A pass that finds it taken does
 * nothing: the one holding it is doing this work, and reads the newest list when its turn
 * comes. Everything below therefore runs alone, start to finish — there is no "older pass"
 * to undo a newer one's record.
 * `restock_alerted` is keyed by the shoe's code WITHOUT punctuation (`key`): the same shoe is
 * "IO2463-102" while it is listed and "IO2463102" once only its sales name it.
 */
export async function restockAlertPass({ now = new Date(), dailyHour = 9, lowAlerts = false, io = ALERT_IO } = {}) {
  const r = await io.lock(() => alertPass({ now, dailyHour, lowAlerts, io }));
  return r?.busy ? { skipped: 'another pass is running', sold_out: 0, low: 0, daily: 0, seeded: false } : r;
}

async function alertPass({ now, dailyHour, lowAlerts, io }) {
  // The chat is read FIRST and may throw: with the setting unreadable nothing is sent and
  // nothing is recorded, so the next pass starts from the same place.
  const chat = await io.chat();
  // The jobs and the window they were counted over come from ONE saved list.
  const { jobs, snapshot } = await io.view();
  const out = { sold_out: 0, low: 0, daily: 0, seeded: false };
  // Rows with no readable note cannot be labelled ("sold 12 in ?? days"): say nothing.
  if (jobs.length && !snapshot) throw new Error('The saved list has no note of its sales window; nothing was sent.');
  const windowDays = snapshot?.windowDays;
  const gen = snapshot?.gen ?? null;
  const known = new Map((await io.known()).map((k) => [k.style, k]));
  const rec = (r, extra = {}) => ({ style: r.key, state: r.state, sizes_out: r.sizes_out, ...extra });
  const onList = new Set(jobs.map((r) => r.key));

  if (!(await io.seeded())) {
    // The first pass ever: everything already low or out is recorded quietly, and NOTHING is
    // posted — not the sellouts, not the daily list. Otherwise the day this goes live the
    // group gets one message per shoe that sold out last month.
    await io.upsert(jobs.map((r) => rec(r, { sold_out_sent: r.state === 'sold_out' })));
    await io.prune([...onList]);
    if (lowAlerts) { await io.claimLow(jobs.filter((r) => r.state === 'low').map((r) => rec(r)), { quiet: true }); await io.setLowSeeded(); }
    await io.setSeeded();                       // last: until it is set, no other pass does anything but this
    out.seeded = true;
    return out;
  }

  // Sold out and not yet told: take them, then send. The group is looked up again AT DISPATCH
  // (io.send asks io.chat when the message's turn in the queue comes): an admin who removed or
  // changed the group meanwhile has said where it must — or must not — go.
  const fresh = jobs.filter((r) => r.state === 'sold_out' && !known.get(r.key)?.sold_out_sent_at);
  const mine = new Set(await io.claimSoldOut(fresh.map((r) => rec(r))));
  const toSend = fresh.filter((r) => mine.has(r.key));
  if (toSend.length && chat) {
    let reached = true;
    try { await io.send(io.chat, devTag(soldOutMessage(toSend, { windowDays, url: pageUrl() }))); out.sold_out = toSend.length; } catch (e) {
      console.error('[restock] sold-out message:', e.message);
      reached = !definitelyNotSent(e);
      // Refused for certain (or no group any more): give them back, so the next pass tries
      // again. Not certain (a timeout): keep them — once, perhaps unseen, beats twice.
      if (definitelyNotSent(e)) await io.clear(toSend.map((r) => r.key));
    }
    if (reached) await logSent(io, 'sold_out', toSend);
  }
  // RUNNING LOW, told at once (owner, 2026-12-10: "every time the stock is low … notify the
  // Telegram chat immediately, do not wait until the next morning"). The same once-only rule
  // as a sellout: taken, then sent; told again only after the shoe had days of stock again.
  if (lowAlerts) {
    const lowNow = jobs.filter((r) => r.state === 'low');
    if (!(await io.lowSeeded())) {
      // The first pass with this switched on: the shoes ALREADY low are recorded quietly —
      // otherwise the day it goes live the group gets every shoe that has been low for weeks.
      await io.claimLow(lowNow.map((r) => rec(r)), { quiet: true });
      await io.setLowSeeded();
      out.low_seeded = true;
    } else {
      const freshLow = lowNow.filter((r) => !known.get(r.key)?.low_sent_at);
      const mineLow = new Set(await io.claimLow(freshLow.map((r) => rec(r))));
      const lowSend = freshLow.filter((r) => mineLow.has(r.key));
      if (lowSend.length && chat) {
        let reached = true;
        try { await io.send(io.chat, devTag(lowMessage(lowSend, { windowDays, url: pageUrl() }))); out.low = lowSend.length; } catch (e) {
          console.error('[restock] running-low message:', e.message);
          reached = !definitelyNotSent(e);
          if (!reached) await io.clearLow(lowSend.map((r) => r.key));
        }
        if (reached) await logSent(io, 'low', lowSend);
      }
    }
    // Days of stock again while still on the list (only a size is out): the next time it runs low is news.
    await io.clearLow(jobs.filter((r) => r.state === 'sizes_out' && known.get(r.key)?.low_sent_at).map((r) => r.key), gen);
  }
  await io.upsert(jobs.map((r) => rec(r)));
  // Back above zero while still on the list (low / a size out): the next sellout is news.
  await io.clear(jobs.filter((r) => r.state !== 'sold_out' && known.get(r.key)?.sold_out_sent_at).map((r) => r.key), gen);
  // A shoe this pass KNEW and that has left the list (restocked, covered, no longer a good
  // seller) is forgotten — only those, and only while the list it read is still the saved one.
  await io.forget([...known.keys()].filter((k) => !onList.has(k)), gen);

  // The EST day of `now`, not of the clock: the day claimed and the day printed are the same one.
  const day = estDate(now);
  if (chat && jobs.length && estHourOf(now) >= dailyHour) {
    const claim = await io.claimDay(day);
    if (claim) {
      let delivered = false; let giveBack = false;
      try {
        await io.send(io.chat, devTag(dailyMessage(jobs, { windowDays, day, url: pageUrl(), isNew: (r) => isNewForDaily(r, known.get(r.key)) })));
        delivered = true;
      } catch (e) {
        console.error('[restock] daily list:', e.message);
        giveBack = definitelyNotSent(e);
      }
      if (delivered) {
        // Telegram HAS the list: the day stays taken whatever happens next. Recording what
        // was on it is tried twice; if it cannot be written, tomorrow's list marks more
        // shoes 🆕 than it should — never a second list today.
        out.daily = jobs.length;
        const daily = jobs.map((r) => rec(r, { daily: true }));
        try { await io.upsert(daily); } catch (e) {
          try { await io.upsert(daily); } catch (e2) { console.error('[restock] daily list sent, but not recorded:', e2.message); }
        }
      } else if (giveBack) {
        // Refused for certain, or no group any more: the day is given back, so the list goes
        // out on a later pass instead of being lost until tomorrow.
        await io.releaseDay(day, claim);
      }
      // Not certain (a timeout after it was handed to Telegram): the day stays taken.
    }
  }
  return out;
}

export const estHourOf = (d = new Date()) => Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' }).format(d));
// A row as the page and the messages want it: `sizes_out` is derived from the saved sizes
// (the table keeps one source for it), numeric columns come back from Postgres as strings,
// `codes` is every code the shoe goes by, and `key` — what the alert history is kept under —
// is the first of them (no punctuation), so it does not change with the code the row happens
// to be SHOWN under (the listed one while it is listed, the sales' one after).
export const jobRow = (r) => {
  const sizes = Array.isArray(r.sizes) ? r.sizes : [];
  const codes = (Array.isArray(r.codes) ? r.codes : String(r.codes || '').split('/')).map(styleKey).filter(Boolean).sort();
  if (!codes.length) codes.push(styleKey(r.style));
  return { ...r, codes, key: codes[0], days_left: r.days_left == null ? null : Number(r.days_left), sizes, sizes_out: sizes.filter((z) => z.out).map((z) => z.size) };
};

/**
 * One daily list per EST day, however many instances: the day is taken in ONE conditional
 * write and only the caller that took it sends. → what the setting held before (to give it
 * back on a refusal), or null when the day is already taken. (`key` is for the tests.)
 */
export async function claimRestockDay(day, key = DAILY_KEY) {
  const row = await getSettingRow(key);
  // Taken already — or a LATER day is ('YYYY-MM-DD' sorts as dates do): a pass that began
  // before midnight must not hand the calendar back to yesterday.
  if (row?.value && /^\d{4}-\d{2}-\d{2}$/.test(row.value) && row.value >= day) return null;
  return (await setSettingIf(key, day, row ? row.value : null, 'restock')) ? { prev: row ? row.value : '' } : null;
}
/** Give the day back after a refused send — only if it is still ours to give. */
export const releaseRestockDay = (day, claim, key = DAILY_KEY) => setSettingIf(key, claim.prev, day, 'restock');

const ALERT_IO = {
  view: async () => { const v = await readRestockJobs(); return { jobs: v.jobs.map(jobRow), snapshot: snapshotOf(v.snapshot) }; },
  known: listRestockAlerted, upsert: upsertRestockAlerted, prune: pruneRestockAlerted, forget: forgetRestockAlerted, clear: clearRestockSoldOut,
  claimSoldOut: claimRestockSoldOut, claimLow: claimRestockLow, clearLow: clearRestockLow, logSent: logRestockAlerts,
  lowSeeded: async () => !!(await getSetting(LOW_SEEDED_KEY)),
  setLowSeeded: () => setSetting(LOW_SEEDED_KEY, new Date().toISOString(), 'restock'),
  chat: restockChatId, send: sendToChatLazy, lock: withRestockAlertLock,
  seeded: async () => !!(await getSetting(SEEDED_KEY)),
  setSeeded: () => setSetting(SEEDED_KEY, new Date().toISOString(), 'restock'),
  claimDay: (day) => claimRestockDay(day), releaseDay: (day, claim) => releaseRestockDay(day, claim),
};

/** The current list, sent now to the group — the "Send the list now" button. Marks nothing. */
export async function sendRestockListNow() {
  const chat = await restockChatId();
  const { jobs, snapshot } = await ALERT_IO.view();
  if (!chat) return { error: 'Save a chat first.' };
  if (!jobs.length) return { error: 'Nothing is low or sold out right now, so there is no list to send.' };
  if (!snapshot) return { error: 'The saved list has no note of its sales window. Press Refresh on the list, then send again.' };
  await sendToChat(chat, devTag(dailyMessage(jobs, { windowDays: snapshot.windowDays, day: estToday(), url: pageUrl() })));
  return { ok: true, shoes: jobs.length };
}

// ── The evening report: the Fast sellers Excel file, to the group ──
// Owner, 2026-12-10: "send the Excel file every day on the Telegram group … check whether those
// stocks are being replenished before sending the file … by the end of the day at around 11 PM,
// Alex can review it". So: the worker's
// tick works the list out FRESH, and only a tick whose run succeeded sends; the file carries a
// sheet of what the LAST report said to restock and how each of those shoes stands now.
const estStamp = (v) => { const d = new Date(v); return Number.isNaN(d.getTime()) ? '' : `${PH_DATETIME.format(d)} EST`; };
const REPORT_IO = {
  view: () => readRestockView({ view: 'fast', limit: 1_000_000 }),
  chat: restockChatId, sendFile: sendChatDocument, events: listRestockAlertEvents,
  last: async () => { try { return JSON.parse((await getSetting(REPORT_LAST_KEY)) || 'null'); } catch { return null; } },   // shape checked by cleanMemo
  remember: (memo) => setSetting(REPORT_LAST_KEY, JSON.stringify(memo), 'restock'),
  claimDay: (day) => claimRestockDay(day, REPORT_DAY_KEY), releaseDay: (day, claim) => releaseRestockDay(day, claim, REPORT_DAY_KEY),
};
/** The report as it would be sent now: the file, its caption, and what it would remember. */
export async function buildRestockReport({ now = new Date(), io = REPORT_IO } = {}) {
  const v = await io.view();
  const snapshot = snapshotOf(v.snapshot);
  const rows = v.rows.map(jobRow).filter((r) => r.good);
  if (!rows.length) return { error: 'There is no fast seller on the saved list, so there is no report to send.' };
  if (!snapshot) return { error: 'The saved list has no note of its sales window. Press Refresh on the list, then send again.' };
  const day = estDate(now);
  let previous = cleanMemo(await io.last());
  // A report is compared with an EARLIER day's, never with itself (a second send the same day).
  if (previous && previous.day >= day) previous = previous.before && previous.before.day < day ? previous.before : null;
  const updated = estStamp(v.counts?.at);
  // What the group was told today. Unreadable = the report goes out without that sheet, not at all.
  let alerted = null;
  // From the start of this EST day — or from the last night report, so a message sent after it (11:30 PM) is not lost.
  try { alerted = alertedToday(rows, io.events ? await io.events(day, previous?.sentAt || null) : [], { clock: (ts) => estStamp(ts) }); } catch (e) { console.error('[restock] report, alerted today:', e.message); }
  return {
    day, shoes: rows.length, jobs: rows.filter(needsRestock).length,
    lines: devTag(reportCaption(rows, { snapshot, day, updated, previous, alerted: alerted || [], url: pageUrl() })),
    file: { filename: `Fast-sellers-${day}.xlsx`, content: buildXlsxBook(fastSellerSheets(rows, { snapshot, updated, made: estStamp(now), previous, alerted })), type: XLSX_MIME },
    memo: { ...reportMemo(rows, day), before: previous ? { day: previous.day, jobs: previous.jobs, sentAt: previous.sentAt } : null },
  };
}
/** "Send the report now" (Settings): the file to the group, now. Marks nothing, remembers nothing. */
export async function sendRestockReportNow({ io = REPORT_IO } = {}) {
  const chat = await io.chat();
  if (!chat) return { error: 'Save a chat first.' };
  // Making the file is OURS to get right: a failure here is not Telegram refusing anything.
  let r;
  try { r = await buildRestockReport({ io }); } catch (e) { console.error('[restock] report:', e.message); return { error: 'The report could not be made, so nothing was sent. Press Refresh on the list and try again.' }; }
  if (r.error) return r;
  await io.sendFile(chat, { lines: r.lines, ...r.file });
  return { ok: true, shoes: r.shoes, jobs: r.jobs };
}
/**
 * The evening send: once per EST day, from `hour` on, however many instances — the day is
 * taken in ONE conditional write (claimRestockDay) and only the caller that took it sends.
 * A send Telegram definitely refused gives the day back (the next tick tries again); one
 * that may have arrived (a timeout) keeps it — never two files in one evening.
 */
export async function restockReportPass({ now = new Date(), hour = 23, io = REPORT_IO } = {}) {
  if (estHourOf(now) < hour) return { sent: false, why: 'before the hour' };
  const chat = await io.chat();
  if (!chat) return { sent: false, why: 'no chat' };
  const day = estDate(now);
  const claim = await io.claimDay(day);
  if (!claim) return { sent: false, why: 'already sent today' };
  let r;
  try { r = await buildRestockReport({ now, io }); } catch (e) { await io.releaseDay(day, claim); throw e; }
  if (r.error) { await io.releaseDay(day, claim); return { sent: false, why: r.error }; }
  try { await io.sendFile(chat, { lines: r.lines, ...r.file }); } catch (e) {
    console.error('[restock] evening report:', e.message);
    if (definitelyNotSent(e)) await io.releaseDay(day, claim);
    return { sent: false, why: e.message };
  }
  // Telegram HAS the file. What it said is remembered for tomorrow's "restocked since"; if
  // that cannot be written, tomorrow compares with an older report — never a second file today.
  try { await io.remember({ ...r.memo, sentAt: now.toISOString() }); } catch (e) { console.error('[restock] evening report sent, but not remembered:', e.message); }
  return { sent: true, shoes: r.shoes, jobs: r.jobs };
}
const everyMin = () => Math.max(10, Number(process.env.RESTOCK_EVERY_MIN) || 30);
const reportHour = () => { const h = Number(process.env.RESTOCK_REPORT_HOUR_EST); return Number.isInteger(h) && h >= 0 && h <= 23 ? h : 23; };

// ── The group's pinned intro ──
// Sent (and pinned) when an admin saves a NEW group, and again on request — its numbers are
// the ones in force at that moment. Why a pin could not be made, in words an admin can act on.
export const pinProblem = (msg) => (/not enough rights|CHAT_ADMIN_REQUIRED|administrator/i.test(String(msg))
  ? 'The message was sent, but the bot could not pin it: make the bot an admin of the group with the “Pin messages” permission, then press “Send and pin the intro again”.'
  : `The message was sent, but it could not be pinned (${msg}).`);
export async function sendRestockIntro(chat, { io = { send: sendAndPin, settings: readRestockSettings } } = {}) {
  if (!chat) return { error: 'Save a chat first.' };
  const lines = devTag(introMessage({ settings: await io.settings(), reportHour: reportHour(), morningHour: dailyListOn() ? dailyHour() : null, everyMin: everyMin(), url: pageUrl() }));
  const r = await io.send(chat, lines);
  return { ok: true, sent: true, pinned: !!r.pinned, note: r.pinned ? null : pinProblem(r.pinError) };
}

// ── The worker ──
// Every 30 minutes (RESTOCK_EVERY_MIN). PRODUCTION ONLY, with no way to force it on anywhere
// else: the worker is the one thing that posts to the group by itself, dev and prod share one
// Telegram bot, and a laptop or a staging server must never post to the real group.
// RESTOCK_WORKER=off switches it off in production. The Refresh button on the page works
// everywhere — it only works the list out, it never posts.
export function restockWorkerEnabled(env = process.env) {
  if (String(env.RESTOCK_WORKER || '').trim().toLowerCase() === 'off') return false;
  return String(env.RAILWAY_ENVIRONMENT_NAME || '').trim().toLowerCase() === 'production';
}
const dailyHour = () => { const h = Number(process.env.RESTOCK_DAILY_HOUR_EST); return Number.isInteger(h) && h >= 0 && h <= 23 ? h : 9; };
// The morning list is OFF since 2026-12-10: low and sold-out shoes are told the moment they
// happen, and the night's Excel report is the day's summary. RESTOCK_DAILY_LIST=on brings it back.
export const dailyListOn = (env = process.env) => String(env.RESTOCK_DAILY_LIST || '').trim().toLowerCase() === 'on';
const NEVER = 99;   // an hour no clock reaches

let started = false;
export function startRestockWorker() {
  if (started) return;
  if (!restockWorkerEnabled()) { console.log('[restock-worker] off (production only)'); return; }
  started = true;
  const every = everyMin() * 60_000;
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      const r = await runRestock({ by: 'auto' });
      // No list, no alerts: a failed read must never look like "everything sold out".
      // Each on its own: an alert pass that fails must not cost the night its report.
      if (r.ok) await restockAlertPass({ dailyHour: dailyListOn() ? dailyHour() : NEVER, lowAlerts: true }).catch((e) => console.error('[restock-worker] alerts:', e.message));
      // The evening report goes out only on a tick whose stock check just succeeded.
      if (r.ok) await restockReportPass({ hour: reportHour() }).catch((e) => console.error('[restock-worker] evening report:', e.message));
      // The gallery's sales by window: a long read, so only when the saved copy is hours old.
      if (await restockWindowsDue().catch(() => false)) { const w = await runRestockWindows(); if (w.error) console.error('[restock-worker] sales by window:', w.error); }
    } catch (e) { console.error('[restock-worker]', e.message); } finally { busy = false; }
  };
  setTimeout(tick, 120_000).unref?.();
  setInterval(tick, every).unref?.();
  console.log(`[restock-worker] on — every ${every / 60_000} min, sold-out + running-low alerts at once, morning list ${dailyListOn() ? `from ${dailyHour()}:00 EST` : 'off'}, Excel report from ${reportHour()}:00 EST`);
}
