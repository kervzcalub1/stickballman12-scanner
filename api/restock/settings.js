// GET  /api/restock/settings                    -> { ok, settings, chatId, canEdit }
// POST /api/restock/settings { minSold, lowDays, windowDays }   the three numbers (then a fresh run)
// POST /api/restock/settings { chatId }         the Telegram group the alerts post to ('' = none)
// POST /api/restock/settings { test: true }     a test message to that group
// POST /api/restock/settings { sendNow: true }  today's list to that group, now
// POST /api/restock/settings { sendReport: true }  the Fast sellers Excel report to that group, now
// Admins only for every POST. The chat is an app setting, so it changes without a deploy, and
// it is the ONLY place the group comes from: no chat saved = nothing is posted
// (docs/context/restock.md).
import { getJsonBody, send, applySecurity, rateLimit, requireRole, isPrivileged } from '../_lib/util.js';
import { dbConfigured, setSetting } from '../_lib/db.js';
import { sendToChat } from '../_lib/telegram.js';
import { SETTINGS_KEY, CHAT_KEY, readRestockSettings, restockChatId, runRestock, sendRestockListNow, sendRestockReportNow } from '../_lib/restock.js';
import { restockSettings, WINDOW_CHOICES } from '../../src/lib/restock.js';

const whole = (v, lo, hi) => { const n = Number(v); return Number.isInteger(n) && n >= lo && n <= hi; };

export default async function handler(req, res) {
  applySecurity(req, res);
  const user = requireRole(req, res, ['warehouse', 'ph_team']);
  if (!user) return;
  if (!rateLimit(req, { windowMs: 60_000, max: 30 })) return send(res, 429, { ok: false, error: 'Rate limit exceeded.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });
  const canEdit = isPrivileged(user.role);
  if (req.method === 'GET') {
    try {
      return send(res, 200, { ok: true, settings: await readRestockSettings(), canEdit, chatId: canEdit ? await restockChatId() : null });
    } catch (e) {
      console.error('[restock/settings]', e.message);
      return send(res, 500, { ok: false, error: 'Could not read the restock settings.' });
    }
  }
  if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'Method not allowed' });
  if (!canEdit) return send(res, 403, { ok: false, error: 'Only an admin can change the restock settings.' });
  const b = await getJsonBody(req);
  const who = user.name || user.username || null;
  if (b.test === true || b.sendNow === true || b.sendReport === true) {
    // Read on its own: a setting we could not read is OUR failure, not Telegram refusing.
    let chat;
    try { chat = await restockChatId(); } catch (e) { console.error('[restock/settings]', e.message); return send(res, 500, { ok: false, error: 'Could not read the saved chat. Nothing was sent.' }); }
    if (!chat) return send(res, 400, { ok: false, error: 'Save a chat first.' });
  }
  try {
    if (b.test === true) {
      const chat = await restockChatId();
      await sendToChat(chat, [{ b: '📦 Restock alerts' }, `Test from ${who || 'the app'} — sold-out shoes and the daily restock list will post here.`]);
      return send(res, 200, { ok: true });
    }
    if (b.sendNow === true) {
      const r = await sendRestockListNow();
      return r.error ? send(res, 400, { ok: false, error: r.error }) : send(res, 200, r);
    }
    if (b.sendReport === true) {
      const r = await sendRestockReportNow();
      return r.error ? send(res, 400, { ok: false, error: r.error }) : send(res, 200, r);
    }
  } catch (e) {
    return send(res, 502, { ok: false, error: `Telegram refused it: ${e.message}. Is the bot a member of that chat?` });
  }
  if (b.chatId !== undefined) {
    const chatId = String(b.chatId ?? '').trim();
    // A Telegram chat id is a number (groups are negative, e.g. -1001234567890) or @channelname.
    if (chatId && !/^(-?\d{5,20}|@[A-Za-z0-9_]{5,32})$/.test(chatId)) return send(res, 400, { ok: false, error: 'A chat id looks like -1001234567890 (or @channelname).' });
    await setSetting(CHAT_KEY, chatId, who);
    return send(res, 200, { ok: true, chatId: chatId || null });
  }
  if (!whole(b.minSold, 1, 10000)) return send(res, 400, { ok: false, error: '“Sells well” is a whole number of pairs, 1 or more.' });
  if (!whole(b.lowDays, 1, 365)) return send(res, 400, { ok: false, error: '“Running low” is a whole number of days, 1 to 365.' });
  if (!WINDOW_CHOICES.includes(Number(b.windowDays))) return send(res, 400, { ok: false, error: `The sales window is one of ${WINDOW_CHOICES.join(', ')} days.` });
  const settings = restockSettings(b);
  await setSetting(SETTINGS_KEY, JSON.stringify(settings), who);
  // New numbers mean a different list: work it out now rather than in up to 30 minutes.
  runRestock({ by: who || 'settings', fresh: true }).catch((e) => console.error('[restock/settings]', e.message));
  return send(res, 200, { ok: true, settings });
}
