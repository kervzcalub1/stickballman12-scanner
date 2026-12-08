// Telling the outside world that a buyer has asked about a pair.
//
// DIRECT to Telegram (api/_lib/telegram.js) when TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID are
// set — the card, the buttons and the photo all go from this server (2026-09-29). Until
// then, and as the way back if it ever has to be undone, it is one POST to the Make.com
// webhook in MAKE_WEBHOOK_URL, from which Make built the card; that payload is unchanged.
// Both are credentials and live only in the environment.
//
// ── Two rules this has to obey ────────────────────────────────────────────────
//
// It must NEVER make the buyer wait. They are standing in a shop; a Make outage, a slow
// scenario or a DNS failure must cost them nothing. So this is called after the response
// has gone out and it swallows everything — the worst case is a line the desk has to
// notice on the screen instead, which is exactly where they used to have to notice it.
//
// It must fire AFTER the market read, not with the add. The buy call is written a few
// seconds later by `priceInBackground`, and a card that goes out first says "not priced"
// on every pair — which is the one thing the approver most needs and the reason to have
// a card at all.
import { getBuyCart, getBuyCartLine, notInWarehouseForSku, lastCartEvent, lastCartEventOf, logCartEvent, createTelegramGroupCard, setTelegramGroupCardMessage, premiumPingPeople, chatsForBuyer } from './db.js';
import { alertUsers, at } from './alerts.js';
import { fundingTarget } from './buycart.js';
import { stockForPair, stockForSizes, stockSentence } from './buyingStock.js';
import { calcPayout, DEFAULT_FEE_PCT, PLATFORMS } from '../../src/lib/payout.js';
import { telegramConfigured, telegramChatId, sendApprovalCard, sendNote, cardKeyboard, groupCardKeyboard } from './telegram.js';
import { cardsIssuable, fundingWords, cardsAskKey, cardsAskMatches } from '../../src/lib/buycartRules.js';
import { compareSizes } from '../../src/lib/codes.js';
import { stockxConfigured, stockxProductBySku } from './stockx.js';
import { salesSentence } from './marketSales.js';
import { notHereSummary, notHereLines } from '../../src/lib/notHere.js';
import { merchantLabel } from '../../src/lib/giftCardMerchants.js';

// "Gift cards: Nike", above the Store line on every card about a request, so the desk and
// the approver see which merchant's cards it needs. Dropped on a request opened before the
// merchant list existed, the same way an empty Store line is.
const merchantLine = (cart) => (merchantLabel(cart?.gc_merchant) ? [`Gift cards: ${merchantLabel(cart.gc_merchant)}`] : []);

// Where the card's SKU line links: the shoe's own StockX page when StockX's catalogue has that
// exact style code (`urlKey`, cached 12 h — the pricing read already warmed it), else a StockX
// search for the code. Never fails the card.
export async function stockxLinkFor(sku) {
  const code = String(sku || '').trim();
  const search = `https://stockx.com/search?s=${encodeURIComponent(code)}`;
  if (!code || !stockxConfigured()) return search;
  try {
    const p = await stockxProductBySku(code);
    return p?.exact && p.urlKey ? `https://stockx.com/${p.urlKey}` : search;
  } catch { return search; }
}

// THE TEST SUITE MUST NOT POST TO TELEGRAM.
//
// The e2e suite builds real requests — `E2E Buyer`, `E2E Store` — and adding a line is
// what sends a card, so every local run put approval cards in front of the desk for pairs
// nobody is buying. Teardown then deletes the cart, and the card OUTLIVES the request it
// describes: tapping its button answers "That buying request does not exist", which is
// the endpoint being correct about a row that is genuinely gone. BC-2923 was one of these.
//
// It is stopped the way the 17TRACK leak is stopped — `playwright.config.js` blanks
// MAKE_WEBHOOK_URL and TELEGRAM_BOT_TOKEN for the server it starts, and vite's devApi only fills a var that is
// `undefined`, so an empty string is already "set" and .env cannot put the real URL back.
//
// IT IS *NOT* GUARDED ON APP_ENV, and that is the correction, not an omission. A guard on
// `APP_ENV !== 'dev'` covers the suite and the developer's own dev server alike — and the
// dev server is where this feature is actually exercised by a person. It shipped that way
// for half an hour and silently swallowed every card from `npm run dev`, which looked
// exactly like Make dropping them: two rounds of chasing the wrong half of the system
// while someone waited. A control that cannot tell a test run from a human doing their
// job is not a control, it is an outage with a rationale.
export const notifyConfigured = () => telegramConfigured() || !!String(process.env.MAKE_WEBHOOK_URL || '').trim();

// WHICH INSTANCE SENT IT. Dev and prod share one bot, one group and one webhook; the
// scenario carries this on every button's callback_data and posts the tap back to the
// matching host, so a card from a dev tunnel is recorded on the dev server and never on
// production. `vite.config.js` pins APP_ENV=dev for the dev server; server.mjs (Railway)
// never sets it, so anything else reads as prod — the safe default, and what Make
// assumes when the field is missing.
export const notifyEnv = () => (process.env.APP_ENV === 'dev' ? 'dev' : 'prod');

const money = (n) => (n == null || !Number.isFinite(Number(n)) ? null : Math.round(Number(n) * 100) / 100);
// A loss reads "-$19.74", not "$-19.74".
const dollars = (n) => (money(n) == null ? '—' : `${money(n) < 0 ? '-' : ''}$${Math.abs(money(n)).toFixed(2)}`);

/**
 * @param {number} cartId
 * @param {number} lineId
 * @param {{ photoFileId?: number|null, photoCount?: number }} [extra]
 */
// PREMIUM and a PROPOSED TIP, in words the group reads at a glance (docs/context/buy-cart.md
// "Premium shoes"): "⭐ PREMIUM — Andrew is proposing a $10.00 tip per pair". `replies` adds
// how to answer it by reply (the one-card-per-shoe card); `buttons` = by the tip buttons on a
// one-size card.
// Which group a card (or a note about a request) goes to — one group per SUPPLIER
// (2026-11-17). A PREMIUM shoe goes to the buyer's premium group when one is set (Check
// Access → "Set premium chat"); everything else goes to the buyer's OWN buying group (Check
// Access → "Set buying chat"); a buyer with neither stays in the main approval group
// (TELEGRAM_CHAT_ID). A failed lookup falls back to the main group — the people who approve
// are in every group, so a card there is still answered, never lost.
async function chatFor(cart, isPremium) {
  try {
    const c = await chatsForBuyer(cart?.buyer_user_id);
    return (isPremium && c.premium) || c.buying || telegramChatId();
  } catch (e) { console.warn('[notify] buyer chat lookup failed — main group:', e.message); return telegramChatId(); }
}

// A PREMIUM shoe calls the people holding `premium_ping` by name (a Telegram mention).
// Returns the caption line + the mention for sendApprovalCard, or nothing. Never fatal: a
// failed lookup costs the card its ping, not the card.
async function premiumPing(isPremium) {
  if (!isPremium) return { lines: [], mentions: [] };
  let people = [];
  try { people = await premiumPingPeople(); } catch (e) { console.warn('[notify] premium ping lookup failed:', e.message); }
  if (!people.length) return { lines: [], mentions: [] };
  const line = `🔔 ${people.map((p) => p.name).join(', ')} — premium shoe, please take a look`;
  return { lines: [line], mentions: [{ line, people }] };
}

export function premiumLines(line, cart, { replies = false, buttons = false } = {}) {
  if (!line?.premium && line?.tip_status == null) return [];
  const who = String(cart?.buyer_name || 'The supplier').trim();
  const tip = money(line.tip_proposed);
  // Premium, no tip proposed: the tip is the desk's call (a blank box on the form).
  if (tip == null) {
    if (line.tip_status === 'approved') return ['⭐ PREMIUM', `✅ Tip set: ${dollars(line.tip_approved)} per pair${line.tip_decided_by ? ` (${line.tip_decided_by})` : ''}`];
    if (line.tip_status === 'declined') return ['⭐ PREMIUM', `No tip${line.tip_decided_by ? ` (${line.tip_decided_by})` : ''}`];
    return [
      `⭐ PREMIUM — ${who} proposed no tip, so the tip is the desk’s call`,
      replies ? 'To set one, reply "tip 10" (per pair), or set it on the request’s page.' : 'To set one, use the request’s page.',
    ];
  }
  const head = `⭐ PREMIUM — ${who} is proposing a ${dollars(tip)} tip per pair`;
  if (line.tip_status === 'approved') {
    const ok = money(line.tip_approved ?? tip);
    return [head, `✅ Tip approved: ${dollars(ok)} per pair${line.tip_decided_by ? ` (${line.tip_decided_by})` : ''}`];
  }
  if (line.tip_status === 'declined') return [head, `❌ Tip declined${line.tip_decided_by ? ` (${line.tip_decided_by})` : ''}`];
  return [
    head,
    replies
      ? `Tip: reply "tip ok" to approve it, "tip no" to decline, or "tip 5" to approve $5 instead. The costs below include it.`
      : buttons
        ? 'Tip: use the tip buttons below (a different amount: on the request’s page). The cost includes it.'
        : 'Approve or decline the tip on the request’s page. The costs below include it.',
  ];
}

// The shoe's pairs already approved or on their way. Never fatal: the card still goes, and says
// the count couldn't be read rather than printing none.
async function notHereCardLines(sku) {
  try {
    return notHereLines(notHereSummary(await notInWarehouseForSku(sku)));
  } catch (e) {
    console.warn(`[notify] ${sku} — could not read what is on its way:`, e.message);
    return notHereLines(null);
  }
}

export async function notifyLineAsked(cartId, lineId, extra = {}) {
  // THIS RETURN USED TO BE SILENT, and it was the only path in here that reached no
  // further and logged nothing — so a server configured not to send looked exactly like a
  // server that had sent successfully. That ambiguity cost two rounds of "no card
  // arrived" with a person waiting, and it is the same lesson as the failed scan: a
  // refusal has to leave a line, or it cannot be told apart from the thing working.
  const direct = telegramConfigured();
  const url = String(process.env.MAKE_WEBHOOK_URL || '').trim();
  if (!direct && !url) {
    console.log(`[notify] line ${lineId} — neither TELEGRAM_BOT_TOKEN/TELEGRAM_CHAT_ID nor MAKE_WEBHOOK_URL is set on this server, so no card was sent`);
    return { sent: false, reason: 'Telegram is not configured' };
  }

  const rawBase = String(process.env.APP_BASE_URL || '').trim().replace(/\/+$/, '');
  // A URL the receiver cannot reach is WORSE than no URL. Make runs on its own servers:
  // handed a localhost link its HTTP module errors, and because that module sits in
  // front of `sendPhoto` the whole scenario dies — so an unreachable photo costs the
  // card, not just the picture. Better to say there isn't one and let the card through.
  const localOnly = /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:|$)/i.test(rawBase);
  const base = localOnly ? '' : rawBase;
  const photoNote = !rawBase
    ? 'APP_BASE_URL is not set on the server, so there is no address to fetch the photo from'
    : localOnly
      ? `APP_BASE_URL is ${rawBase}, which only resolves on the machine running the app — set it to a public origin (a tunnel, or the deployed host)`
      : null;

  try {
    const [cart, line] = await Promise.all([getBuyCart(cartId), getBuyCartLine(cartId, lineId)]);
    if (!cart || !line) {
      console.warn(`[notify] cart ${cartId} line ${lineId} — gone before the card could be built`);
      return { sent: false, reason: 'cart or line is gone' };
    }

    // Never fatal. A Shopify outage costs the card its stock line, not its existence.
    let stock = null;
    try { stock = await stockForPair({ sku: line.sku, size: line.size }); } catch { /* noted below */ }

    // BOTH platforms, not just the winner. The stored snapshot keeps only the best one —
    // enough to make a call, and not enough to judge it. An approver comparing "98.9% via
    // Alias" against "12% via StockX" is looking at a very different decision from one
    // where the two agree, and the second number is what tells them which they are in.
    //
    // Re-derived rather than stored: both market prices and the landed cost are already
    // on the line, and `calcPayout` is the same function the calculator and the screen
    // run. Deriving it here cannot drift from them; a second stored column could.
    const cost = money(line.final_cost);
    const byPlatform = (cost == null ? [] : [
      ['alias', money(line.alias_price)],
      ['stockx', money(line.stockx_price)],
    ].filter(([, price]) => price != null && price > 0)
      .map(([key, price]) => {
        const p = calcPayout(key, price, cost, DEFAULT_FEE_PCT[key]);
        return {
          platform: key,
          label: PLATFORMS.find((x) => x.key === key)?.label || key,
          // The lowest ask on that platform — the number the call was computed FROM.
          // Shown because an approver cannot sanity-check a percentage against a shoe
          // they know, and can against a price.
          market: price,
          payout: money(p.payout),
          profit: money(p.profit),
          roi: money(p.roi),
        };
      }))
      // The WINNING platform first — the one `Decision` and `Profit` above refer to —
      // then the rest by ROI. `dealVerdict` does not simply pick the biggest ROI (a slow
      // seller can lose to a smaller, faster margin), so sorting on ROI alone would have
      // quietly put the loser on the top line.
      .sort((a, b) => {
        const best = line.best_platform;
        if (a.platform === best && b.platform !== best) return -1;
        if (b.platform === best && a.platform !== best) return 1;
        return (b.roi ?? -Infinity) - (a.roi ?? -Infinity);
      });

    const call = line.verdict ? {
      verdict: line.verdict,
      profit: money(line.profit),
      roi: money(line.roi),
      platform: line.best_platform || null,
      payout: money(line.best_payout),
      alias: money(line.alias_price),
      stockx: money(line.stockx_price),
      liquidity: line.liquidity || null,
      lands_at: cost,
      // Every platform we have a price for, best first. `platform`/`roi` above stay the
      // WINNER, so nothing reading the old fields changes meaning.
      platforms: byPlatform,
    } : null;

    // A ready-to-send caption. Built HERE rather than in Make so the wording lives with
    // the rules it describes — a card that says "BUY" while the screen says "Pass"
    // because somebody edited a scenario is the failure worth spending a field on.
    //
    // Four labelled blocks, blank-line separated. On a phone in a group chat a wall of
    // dot-separated values is one long line to squint at; a labelled block is something
    // you can find the number in without reading the rest. The order is the order an
    // approver decides in: what it is, what it costs, what it earns, what we already
    // hold — and only then the paperwork.
    const priced = call && call.verdict;
    const ping = await premiumPing(!!line.premium);
    const notHere = await notHereCardLines(line.sku);
    const caption = [
      // A BUYER'S CHANGE to a pair already asked about heads the re-posted card, so the
      // group knows this replaces the one above and what moved (cart/line patch).
      ...(extra.edited ? [String(extra.edited), ''] : []),
      // WHAT THE SHOE IS, on its own lines. The style code alone identified the pair for
      // anyone holding it, and for nobody else — an approver reading a group chat knows
      // "Air Jordan 1 Mid 'Patent Bred Toe'" and does not carry HV4091-006 in their head.
      // The name is dropped rather than printed empty: a blank first line reads as a
      // broken card, and the code below still says exactly which pair this is.
      ...(String(line.name || '').trim() ? [String(line.name).trim()] : []),
      line.sku,
      ...(line.size ? [`Size: ${line.size}`] : []),
      // Read off the LINE, not the call. What a pair costs us is its shelf price through
      // the cost stack — it exists whether or not Alias and StockX answered, and an
      // approver looking at an unpriced pair still wants to know what it would cost.
      `Shelf ${dollars(line.shelf_price)}${money(line.final_cost) != null ? ` · costs us ${dollars(line.final_cost)}/unit` : ''}`,
      ...premiumLines(line, cart, { buttons: direct }),
      ...ping.lines,
      // HOW MANY THE SHOP HAS, when the buyer counted. Most approvals happen from this
      // card rather than the screen, and the tap IS the decision — so the number the
      // quantity is chosen against has to be on the card, not only in the app. Omitted
      // entirely when uncounted: a "0 in store" line would argue against a purchase
      // nobody argued against.
      ...(line.available_qty != null ? [`In store: ${line.available_qty}`] : []),
      ...(line.full_box ? ['📦 Full box'] : []),
      '',
      'Payout Engine Result:',
      // No market is not a bad call, and must never render as one. "We didn't look" and
      // "we looked and it's bad" are different answers to somebody deciding whether to
      // spend, so the block says which rather than printing an empty Decision line.
      ...(priced
        ? [
          `Decision: ${String(call.verdict).toUpperCase()}`,
          `Profit: ${dollars(call.profit)}`,
          // One line per platform we have a price for, best first. The `Profit:` line
          // above is the WINNING platform's, so repeating it in brackets here printed
          // the same figure twice; the other platform's money is on `call.platforms`
          // for anything that needs it.
          //
          // Both matter because two platforms agreeing and two platforms disagreeing are
          // different decisions, and the snapshot only ever kept the winner — enough to
          // make a call, not enough to judge one.
          ...(byPlatform.length
            ? byPlatform.map((p) => `${p.label}: ${dollars(p.market)} ask · ${p.roi != null ? `${p.roi.toFixed(1)}%` : '—'} ROI`)
            : [`${call.roi != null ? `${call.roi.toFixed(1)}%` : '—'} ROI via ${call.platform || '—'}`]),
        ]
        : ['Not priced — no Alias or StockX market for this size right now.']),
      // HOW FAST THIS SIZE SELLS on the market (Alias/GOAT recent sales) — what the
      // approver reads on StockX's Sales tab, brought onto the card (floor feedback,
      // 2026-11-02). Omitted when it couldn't be read, never printed as "0 sold".
      ...(line.market_sales ? ['', `Market sales (GOAT/Alias), size ${line.size}:`, salesSentence(line.market_sales)] : []),
      '',
      'Inventory:',
      stock ? stockSentence(stock) : 'Stock could not be read.',
      ...notHere,
      '',
      cart.cart_code,
      `Supplier: ${cart.buyer_name}`,
      // Dropped rather than printed empty: "Store: —" reads like a missing field the
      // approver should chase, and a request cannot be sent without a store anyway.
      ...merchantLine(cart),
      ...(cart.retailer ? [`Store: ${cart.retailer}`] : []),
    ].join('\n');

    const body = {
      event: 'buying_line_asked',
      env: notifyEnv(),
      sent_at: new Date().toISOString(),
      request: {
        id: Number(cart.id),
        code: cart.cart_code,
        buyer: cart.buyer_name,
        retailer: cart.retailer || null,
        gc_merchant: merchantLabel(cart.gc_merchant),
        purpose: cart.purpose || null,
        status: cart.status,
      },
      line: {
        id: Number(line.id),
        sku: line.sku,
        size: line.size || null,
        name: line.name || null,
        colorway: line.colorway || null,
        shelf_price: money(line.shelf_price),
        // The buyer states no quantity — it is the decision being asked for, and the
        // approve call below will not be accepted without one.
        qty: null,
        // What they DID state: how many are on the shelf. null means they didn't count,
        // which Make must not render as a zero.
        available_qty: line.available_qty == null ? null : Number(line.available_qty),
        full_box: !!line.full_box,
      },
      call,
      market_sales: line.market_sales || null,
      stock,
      photo: {
        file_id: extra.photoFileId ?? null,
        count: extra.photoCount ?? 0,
        // An ABSOLUTE url Make can fetch with the API key. Relative would be useless —
        // the scenario has no idea where we live. `APP_BASE_URL` is the one thing this
        // needs from the environment beyond the key itself; without it the field is null
        // and the card simply goes out without a picture.
        url: (base && extra.photoFileId) ? `${base}/api/cart/shoe-photo?fileId=${extra.photoFileId}` : null,
        // Named so nobody has to guess. The VALUE never leaves the server.
        auth_header: 'x-api-key',
        // WHY there is no url, in words. A null with no reason sends somebody reading a
        // Make execution off to check the wrong thing.
        unavailable: (extra.photoFileId && !base) ? photoNote : null,
      },
      caption,
      // Exactly what to post back, minus the quantity the approver chooses. Spelled out
      // so the scenario does not have to know our URL shapes.
      decide: {
        cart_id: Number(cart.id),
        line_ids: [Number(line.id)],
        approve_needs: 'qty',
      },
    };

    if (direct) {
      // Straight to the group. The photo goes up as bytes from R2 — no public url, no
      // tunnel — and the buttons carry the same callback data Make's did.
      const msg = await sendApprovalCard({
        caption,
        keyboard: cardKeyboard(Number(cart.id), Number(line.id), notifyEnv(),
          { tip: line.tip_status === 'proposed' ? money(line.tip_proposed) : null }),
        photoFileId: extra.photoFileId ?? null,
        // The SKU line opens the shoe on StockX — sales, asks, bids at a tap.
        links: [{ line: line.sku, url: await stockxLinkFor(line.sku) }],
        mentions: ping.mentions,
        chatId: await chatFor(cart, !!line.premium),
      });
      console.log(`[notify] ${cart.cart_code} ${line.sku}/${line.size || '—'} → Telegram message ${msg?.message_id}`
        + `${msg?.photo ? ' (with photo)' : ' (no photo)'}`);
      return { sent: true };
    }

    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      console.error(`[notify] ${cart.cart_code} ${line.sku}/${line.size || '—'} — Make answered ${res.status}`);
      return { sent: false, reason: `webhook ${res.status}` };
    }
    // A SUCCESSFUL SEND LEAVES A LINE TOO.
    //
    // Only failures logged, so "no card arrived" had two explanations that looked
    // identical from here: we never sent, or we sent and the scenario dropped it. Twice
    // that cost a round of guessing with a person waiting. A send is the one moment we
    // can testify to, so it says so — with what Make answered, because a 200 from the
    // webhook means QUEUED, not delivered.
    console.log(`[notify] ${cart.cart_code} ${line.sku}/${line.size || '—'} → Make ${res.status}`
      + `${body.photo.url ? ' (with photo)' : ' (no photo)'}`);
    return { sent: true };
  } catch (e) {
    // Swallowed on purpose. See the header: the buyer must never pay for this.
    console.error(`[notify] could not send the card (${direct ? 'Telegram' : 'Make'}):`, e.message);
    return { sent: false, reason: e.message };
  }
}

/**
 * SEVERAL SIZES OF ONE SHOE → ONE CARD (2026-10-24, docs/context/buy-cart.md → "One card
 * per shoe"). A buyer asking about 8–12 put nine cards in the group, one per size, each
 * with its own photo and buttons; the group asked for one, answered by replying to it:
 *
 *   11 x 3
 *   10.5 x 4
 *
 * The lines are still one per size underneath — funding, receipts and the pack list read
 * them exactly as before. Only the card is shared. Each size keeps a short line with its
 * own buy call, because the market is per size and the call is what the approver decides on.
 *
 * Make (no TELEGRAM_BOT_TOKEN) has no reply handler, so there it is still a card per size.
 *
 * @param {number} cartId
 * @param {number[]} lineIds  every size of one SKU, from one "Ask about N sizes"
 * @param {{ photoFileId?: number|null, photoCount?: number }} [extra]
 */
export async function notifyGroupAsked(cartId, lineIds, extra = {}) {
  if (lineIds.length < 2 || !telegramConfigured()) {
    for (const id of lineIds) await notifyLineAsked(cartId, id, extra);
    return { sent: true, perLine: true };
  }
  try {
    const cart = await getBuyCart(cartId);
    // Smallest size first, whatever order the buyer tapped them in.
    const lines = (await Promise.all(lineIds.map((id) => getBuyCartLine(cartId, id)))).filter(Boolean)
      .sort((a, b) => compareSizes(a.size, b.size));
    if (!cart || !lines.length) {
      console.warn(`[notify] cart ${cartId} lines ${lineIds.join(',')} — gone before the card could be built`);
      return { sent: false, reason: 'cart or lines are gone' };
    }
    const first = lines[0];
    let stock = null;
    try { stock = await stockForSizes({ sku: first.sku, sizes: lines.map((l) => l.size) }); } catch { /* noted below */ }

    // The price most of the run is ticketed at goes in the header; a size that differs says
    // its own on its row — the same "one price, with exceptions" the form uses.
    const tally = new Map();
    for (const l of lines) tally.set(money(l.shelf_price), (tally.get(money(l.shelf_price)) || 0) + 1);
    const shelf = [...tally.entries()].sort((a, b) => b[1] - a[1])[0][0];
    const headLine = lines.find((l) => money(l.shelf_price) === shelf);

    // Full box said of every size → once in the header; of some → on those rows.
    const allFullBox = lines.every((l) => l.full_box);
    const row = (l) => {
      const bits = [l.size || '—'];
      bits.push(l.available_qty != null ? `${l.available_qty} in store` : 'Did not count');
      if (money(l.shelf_price) !== shelf) bits.push(`shelf ${dollars(l.shelf_price)}`);
      // Never an empty verdict: "we didn't look" and "we looked and it's bad" differ.
      if (l.verdict) {
        bits.push(`${String(l.verdict).toUpperCase()}${money(l.profit) != null ? ` ${dollars(l.profit)}` : ''}`);
        if (money(l.roi) != null) bits.push(`${money(l.roi).toFixed(1)}% ROI`);
      } else bits.push('not priced');
      // The size's market sales, short: "48 sold/30d avg $58" (full sentence on a one-size card).
      const ms = l.market_sales;
      if (ms) bits.push(ms.sold_30d ? `${ms.sold_30d}${ms.capped ? '+' : ''} sold/30d avg $${Number(ms.avg_30d).toFixed(0)}` : 'no sales/30d');
      if (l.full_box && !allFullBox) bits.push('full box');
      return bits.join(' · ');
    };

    let inventory = 'Stock could not be read.';
    if (stock) {
      const all = [...stock.values()];
      const held = lines.map((l) => [l.size, stock.get(l.size)?.we_hold || 0]).filter(([, n]) => n > 0);
      const onTheseSizes = all.reduce((n, s) => n + (s?.ours?.on_hand || 0), 0);
      const other = Math.max(0, (all[0]?.style_on_hand || 0) - onTheseSizes);
      const recordsOnly = all.find((s) => s?.basis === 'our_records_only');
      inventory = `${held.length ? `On hand: ${held.map(([sz, n]) => `${sz} ×${n}`).join(', ')}` : 'None of these sizes on hand'}`
        + `${other > 0 ? ` (${other} in other sizes)` : ''}.`
        + `${recordsOnly ? ` Our own records only (${recordsOnly.shopify.unavailable}).` : ''}`;
    }

    const ping = await premiumPing(lines.some((l) => l.premium));
    const notHere = await notHereCardLines(first.sku);
    const caption = [
      ...(String(first.name || '').trim() ? [String(first.name).trim()] : []),
      first.sku,
      `Shelf ${dollars(shelf)}${money(headLine?.final_cost) != null ? ` · costs us ${dollars(headLine.final_cost)}/unit` : ''}`,
      ...premiumLines(first, cart, { replies: true }),
      ...ping.lines,
      ...(allFullBox ? ['📦 Full box'] : []),
      '',
      `Sizes (${lines.length}):`,
      ...(lines.some((l) => l.market_sales) ? ['(sold/30d = market sales on GOAT/Alias for that size)'] : []),
      ...lines.map(row),
      '',
      'Inventory:',
      inventory,
      ...notHere,
      '',
      cart.cart_code,
      `Supplier: ${cart.buyer_name}`,
      ...merchantLine(cart),
      ...(cart.retailer ? [`Store: ${cart.retailer}`] : []),
      '',
      // The example uses THIS card's sizes (and the count in store, when there is one) —
      // a made-up "9 x 5" under a card of 10.5 / 11 / 11.5 read as an instruction.
      'To approve, REPLY to this card — one size per line, e.g.:',
      ...lines.slice(0, 2).map((l) => `${l.size} x ${l.available_qty > 0 ? l.available_qty : 1}`),
      ...(lines.length > 2 ? [`A range works too: ${lines[0].size}-${lines[lines.length - 1].size} x 1 · or "all x 1".`] : []),
      // The plain-words answers people actually type (floor feedback, 2026-11-02).
      `Or just reply: take all (what’s in store) · take all except ${lines[0].size} · 2 each · no`,
      'No quantity means 1. Sizes you leave out are turned down. A new reply replaces the last one (edits aren’t read).',
    ].join('\n');

    const chatId = await chatFor(cart, lines.some((l) => l.premium));
    const card = await createTelegramGroupCard({
      cartId, sku: first.sku, lineIds: lines.map((l) => Number(l.id)), chatId, env: notifyEnv(),
    });
    const msg = await sendApprovalCard({
      caption,
      keyboard: groupCardKeyboard(card.id, notifyEnv()),
      photoFileId: extra.photoFileId ?? null,
      links: [{ line: first.sku, url: await stockxLinkFor(first.sku) }],
      mentions: ping.mentions,
      chatId,
    });
    if (msg?.message_id) await setTelegramGroupCardMessage(card.id, msg.message_id);
    console.log(`[notify] ${cart.cart_code} ${first.sku} × ${lines.length} sizes → Telegram message ${msg?.message_id} (one card)`
      + `${msg?.photo ? ' (with photo)' : ' (no photo)'}`);
    return { sent: true };
  } catch (e) {
    console.error('[notify] could not send the one-card-per-shoe card:', e.message);
    return { sent: false, reason: e.message };
  }
}

/**
 * The buyer X'd out an approved pair — or put it back (cart/line `skip`). A plain note to
 * the group: the approver who said yes, and the desk about to fund, both need to know the
 * total just moved. Fire-and-forget like every notice here; Make has no route for it.
 */
export async function notifyLineSkipped(cartId, line, actor, { undo = false } = {}) {
  if (!telegramConfigured()) {
    console.log(`[notify] cart ${cartId} line ${line?.id} ${undo ? 'unskipped' : 'skipped'} — Telegram is not configured, so nothing was sent`);
    return { sent: false, reason: 'Telegram is not configured' };
  }
  try {
    const cart = await getBuyCart(cartId);
    if (!cart) return { sent: false, reason: 'cart is gone' };
    const who = actor?.name || actor?.username || cart.buyer_name || 'The buyer';
    const pair = `${line.sku}${line.size ? ` size ${line.size}` : ''}${Number(line.qty) > 0 ? ` ×${line.qty}` : ''}`;
    const caption = [
      undo
        ? `↩️ ${cart.cart_code} — ${who} IS buying ${pair} after all`
        : `✕ ${cart.cart_code} — ${who} is NOT buying ${pair} (it was approved)`,
      `To fund now: ${fundingWords(cart)} · ${Number(cart.approved_count) || 0} size${Number(cart.approved_count) === 1 ? '' : 's'} approved`,
      ...merchantLine(cart),
      ...(cart.retailer ? [`Store: ${cart.retailer}`] : []),
    ].join('\n');
    // Said where the pair's card is: a premium pair's in the buyer's premium group.
    const msg = await sendNote(caption, await chatFor(cart, !!line.premium));
    console.log(`[notify] ${cart.cart_code} ${line.sku}/${line.size || '—'} ${undo ? 'back on' : 'not buying'} → Telegram message ${msg?.message_id}`);
    return { sent: true };
  } catch (e) {
    console.error('[notify] could not send the not-buying note:', e.message);
    return { sent: false, reason: e.message };
  }
}

/**
 * An approver changed HOW MANY of an approved pair after the cards went out
 * (cart/line-qty). A plain note to the group, like the X-out one: the buyer in the shop
 * and the desk holding the cards both need the new number, and what it does to the money.
 * `ask` = what the approver chose about the shortfall: 'asked' | 'not_asked' | null (none).
 */
export async function notifyLineQtyChanged(cartId, line, actor, { from, ask = null } = {}) {
  if (!telegramConfigured()) {
    console.log(`[notify] cart ${cartId} line ${line?.id} qty changed — Telegram is not configured, so nothing was sent`);
    return { sent: false, reason: 'Telegram is not configured' };
  }
  try {
    const cart = await getBuyCart(cartId);
    if (!cart) return { sent: false, reason: 'cart is gone' };
    const who = actor?.name || actor?.username || 'An approver';
    const pair = `${line.sku}${line.size ? ` size ${line.size}` : ''}`;
    const short = money(fundingTarget(cart) - (Number(cart.gc_total) || 0));
    const caption = [
      `✏️ ${cart.cart_code} — ${who} changed ${pair}: ×${from} → ×${line.qty} (the cards are already out)`,
      `To fund now: ${fundingWords(cart)} · ${dollars(cart.gc_total)} on cards`,
      short > 0
        ? (ask === 'asked'
          ? `Short ${dollars(short)} — the gift card desk has been asked for it.`
          : `Short ${dollars(short)} — the gift card desk has NOT been asked yet.`)
        : 'The cards already out cover it.',
      ...merchantLine(cart),
      ...(cart.retailer ? [`Store: ${cart.retailer}`] : []),
    ].join('\n');
    const msg = await sendNote(caption, await chatFor(cart, !!line.premium));
    console.log(`[notify] ${cart.cart_code} ${pair} qty ×${from} → ×${line.qty} → Telegram message ${msg?.message_id}`);
    return { sent: true };
  } catch (e) {
    console.error('[notify] could not send the quantity-changed note:', e.message);
    return { sent: false, reason: e.message };
  }
}

/**
 * A REQUEST-level event: the buyer closed their list, or opened it again.
 *
 * Same webhook, same `event` field; the scenario routes on it and posts the caption as
 * a plain message — no photo, no buttons, nothing to decide. Plain text only: the Make
 * side sends it with no parse mode, so a stray `*` or `<` would print, not format.
 *
 * Why the group hears about it at all: the desk funds a TOTAL, and a list that has just
 * been closed is a total that is now final — while a list that has just been re-opened
 * is a total about to move, possibly after cards have already gone out. Both change
 * what the person holding the cards should do next.
 *
 * Fire-and-forget, like the line card: the buyer never waits on Make.
 *
 * @param {number} cartId
 * @param {'buying_request_closed'|'buying_request_reopened'} event
 * @param {object} [actor]  who pressed it (the caption names the buyer off the request)
 */
export async function notifyRequestEvent(cartId, event, actor = null, { autoDeclined = 0 } = {}) {
  const direct = telegramConfigured();
  const url = String(process.env.MAKE_WEBHOOK_URL || '').trim();
  if (!direct && !url) {
    console.log(`[notify] cart ${cartId} ${event} — Telegram is not configured on this server, so nothing was sent`);
    return { sent: false, reason: 'Telegram is not configured' };
  }
  try {
    const cart = await getBuyCart(cartId);
    if (!cart) return { sent: false, reason: 'cart is gone' };
    const n = (v) => Number(v) || 0;
    const target = fundingTarget(cart);
    const skipped = n(cart.skipped_count);
    const rejected = n(cart.line_count) - n(cart.approved_count) - n(cart.pending_count) - skipped;
    const pairs = (k) => `${k} pair${k === 1 ? '' : 's'}`;
    const closed = event === 'buying_request_closed';
    const caption = [
      closed
        ? `${cart.cart_code} — ${cart.buyer_name} closed the request`
        : `${cart.cart_code} — ${cart.buyer_name} re-opened the request and is adding more pairs`,
      `${pairs(n(cart.line_count))} asked · ${n(cart.approved_count)} approved · ${n(cart.pending_count)} still waiting${rejected > 0 ? ` · ${rejected} turned down` : ''}${skipped > 0 ? ` · ${skipped} not buying` : ''}`,
      // Said in words: nobody pressed "turn down" on these — the close did.
      ...(closed && autoDeclined > 0
        ? [`${pairs(autoDeclined)} had no answer yet — turned down automatically when the request was closed. To buy ${autoDeclined === 1 ? 'it' : 'them'} after all, change the decision on the request.`]
        : []),
      closed
        ? `Approved: ${fundingWords(cart)}${n(cart.gc_total) > 0 ? ` · ${dollars(cart.gc_total)} in cards already issued` : ''}`
        : n(cart.gc_total) > 0
          ? `Cards issued so far: ${dollars(cart.gc_total)} — a top-up may be needed once the new lines are approved.`
          : 'No cards issued yet.',
      ...merchantLine(cart),
      ...(cart.retailer ? [`Store: ${cart.retailer}`] : []),
    ].join('\n');

    const body = {
      event,
      env: notifyEnv(),
      sent_at: new Date().toISOString(),
      request: {
        id: Number(cart.id),
        code: cart.cart_code,
        buyer: cart.buyer_name,
        retailer: cart.retailer || null,
        gc_merchant: merchantLabel(cart.gc_merchant),
        purpose: cart.purpose || null,
        status: cart.status,
        line_count: n(cart.line_count),
        pending_count: n(cart.pending_count),
        approved_count: n(cart.approved_count),
        rejected_count: Math.max(0, rejected),
        skipped_count: skipped,
        approved_amount: money(cart.approved_amount),
        funding_target: money(target),
        gc_total: money(cart.gc_total),
      },
      caption,
    };
    if (direct) {
      const msg = await sendNote(caption, await chatFor(cart, false));   // the buyer's own group
      console.log(`[notify] ${cart.cart_code} ${event} → Telegram message ${msg?.message_id}`);
      return { sent: true };
    }
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      console.error(`[notify] ${cart.cart_code} ${event} — Make answered ${res.status}`);
      return { sent: false, reason: `webhook ${res.status}` };
    }
    console.log(`[notify] ${cart.cart_code} ${event} → Make ${res.status}`);
    return { sent: true };
  } catch (e) {
    console.error(`[notify] could not send ${event} (${direct ? 'Telegram' : 'Make'}):`, e.message);
    return { sent: false, reason: e.message };
  }
}

// ---------------------------------------------------------------------------
// "Your turn" for the gift card desk — a DIRECT message, not the group.
//
// The moment a request can take cards (`cardsIssuable`: the buyer closed the list and
// every line is decided) and the cards recorded so far don't cover the approved total,
// each person holding `issue_gift_cards` with a linked Telegram account is told, in
// their own chat with the bot: who is waiting, on which request, for how much.
//
// Called after the two writes that can make a request ready — the buyer closing the
// list (cart/submit) and a decision (cart/decide, a Telegram tap) — fire-and-forget like
// every other notice here. Said ONCE per amount: the last `cards_requested` event holds
// the figure, so a second decision that changes nothing stays quiet, while a re-opened
// list that adds approved pairs announces the top-up.
//
// A person who never pressed Start on the bot cannot be messaged first (Telegram's
// rule); every skip and failure is a row in `alert_log`, so "I never got it" has an answer.
//
// …unless an approver CHOSE NOT TO ASK for that amount (`cards_not_asked`, written when a
// quantity is raised after the cards are out and they press "Don't ask now" —
// cart/line-qty). Then the automatic sends stay quiet for that same figure; `asked: true`
// is the person pressing "Ask for $X more" later (cart/ask-cards, or the opt-in on the
// change itself), which goes through regardless. A different amount (a new pair approved,
// another change) is a new question and is announced as before.
// Why `notifyIssuersIfReady` didn't send, in words for the person who asked it to.
const ISSUER_ASK_WHY = {
  'Telegram is not configured': 'Telegram isn’t set up on this server, so the desk can’t be messaged from here.',
  'already announced': 'The gift card desk has already been asked for this amount.',
  'no DM went through': 'Nobody on the gift card desk could be messaged — they need to link Telegram on Check Access and press Start on the bot.',
  'not ready for cards': 'The buyer is adding to the list again — the desk is told when they close it.',
  'already covered': 'The cards recorded already cover it.',
};
export const issuerAskWhy = (reason) => ISSUER_ASK_WHY[reason] || `The desk wasn’t messaged: ${reason}.`;

export async function notifyIssuersIfReady(cartId, { asked = false } = {}) {
  if (!telegramConfigured()) return { sent: false, reason: 'Telegram is not configured' };
  try {
    const cart = await getBuyCart(cartId);
    if (!cart || cart.funding_method === 'company_card') return { sent: false, reason: 'not a gift-card request' };
    if (!cardsIssuable(cart) || !['approved', 'funded'].includes(cart.status)) return { sent: false, reason: 'not ready for cards' };
    const target = fundingTarget(cart);
    const issued = Number(cart.gc_total) || 0;
    const owed = money(target - issued);
    if (!(owed > 0)) return { sent: false, reason: 'already covered' };

    // Once per ASK — the amount owed WITH the cards already on file (`cardsAskKey`): a
    // top-up that happens to equal the first funding is still a new ask.
    const tag = `$${owed.toFixed(2)}`;
    const last = await lastCartEvent(cartId, 'cards_requested');
    if (last && cardsAskMatches(last.body, owed, issued)) return { sent: false, reason: 'already announced' };
    if (!asked) {
      const held = await lastCartEventOf(cartId, ['cards_requested', 'cards_not_asked']);
      if (held?.kind === 'cards_not_asked' && cardsAskMatches(held.body, owed, issued))
        return { sent: false, reason: 'not asked — held back on purpose' };
    }

    // Through the one alert sender (api/_lib/alerts.js): required for everyone holding
    // issue_gift_cards, logged per person, a 403 marks that person's link broken.
    const n = Number(cart.approved_count) || 0;
    const body = [
      `${cart.buyer_name || 'The buyer'} is waiting for gift cards on ${cart.cart_code} — ${dollars(owed)}`,
      issued > 0
        ? `${dollars(issued)} is already on cards; ${fundingWords(cart)} in all (${n} pair${n === 1 ? '' : 's'}).`
        : `${n} pair${n === 1 ? '' : 's'} approved: ${fundingWords(cart)}.`,
      ...merchantLine(cart),
      ...(cart.retailer ? [`Store: ${cart.retailer}`] : []),
    ].join('\n');
    const { sentTo } = await alertUsers('buy.cards_needed', {
      ref: `cart:${Number(cart.id)}`, code: cart.cart_code, body,
      path: at('buying', `request=${Number(cart.id)}`),
    });
    if (!sentTo.length) return { sent: false, reason: 'no DM went through' };
    await logCartEvent({ cartId, kind: 'cards_requested', body: `${cardsAskKey(owed, issued)} — gift card desk told on Telegram: ${sentTo.join(', ')}` });
    console.log(`[notify] ${cart.cart_code} waiting for ${tag} in gift cards → DM to ${sentTo.join(', ')}`);
    return { sent: true, to: sentTo };
  } catch (e) {
    console.error(`[notify] gift-card DM for cart ${cartId} failed:`, e.message);
    return { sent: false, reason: e.message };
  }
}
