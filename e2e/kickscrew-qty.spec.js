// KicksCrew → Oversell check → "# Correct count" (docs/context/kickscrew.md "Correct a
// count"): set the quantity of one KicksCrew listing, on live numbers only.
// Nothing here reaches KicksCrew or Shopify: the service is driven with stand-ins, the test
// server has no KicksCrew key, and the page test answers the two API calls itself.
import { test, expect } from '@playwright/test';
import { signToken } from '../api/_lib/util.js';
import { loadEnv, loginAs } from './helpers/auth.js';
import { runKcQty, KcQtyRefused } from '../api/_lib/kickscrew-qty.js';
import { kcBatchUpdate } from '../api/_lib/kickscrew.js';

loadEnv();
const token = (role) => ({ Authorization: `Bearer ${signToken({ uid: '424245', username: `e2e_${role}`, name: 'E2E KC Qty', role })}` });

const P = 'gid://shopify/Product/1';
const stored = (qty) => [{ variant_id: 'v1', product_id: P, product_title: 'Jordan 4 Bred (IX8180-001)', status: 'ACTIVE', size: '8.5', price: '297', qty, style: 'IX8180-001' }];
const listing = (qty, id = 'k1') => ({ id, style_key: 'IX8180001', model_no: 'IX8180-001', size: '8.5', size_system: 'US', us_size: '8.5', qty, price: 297 });
const KEY = 'IX8180001|8.5';
// A world: what our copies say, and what Shopify / KicksCrew answer live.
function world({ copyShop = 5, copyKc = 7, liveShop = 5, liveKc = [listing(7)], sendOn = true, answer = { status: 200, readable: true, data: [{}], errors: [] } } = {}) {
  const log = { sent: [], audit: [], claims: 0, released: 0 };
  const io = {
    configured: () => true, sendOn: () => sendOn,
    shopify: async () => stored(copyShop), listings: async () => [listing(copyKc)], catalog: async () => [], overrides: async () => [],
    liveProduct: async (id) => ({ variants: [{ variantId: 'v1', productId: id, productTitle: 'Jordan 4 Bred (IX8180-001)', status: 'ACTIVE', size: '8.5', price: '297', qty: liveShop, style: 'IX8180-001' }] }),
    liveModel: async () => liveKc,
    claim: async () => { log.claims += 1; return true; }, hold: async () => true, release: async () => { log.released += 1; },
    auditStart: async (a) => { log.audit.push(a); return 1; }, auditFinish: async (id, r) => { log.audit.push(r); },
    sendQty: async (items) => { log.sent.push(items); return answer; }, resync: () => {},
  };
  return { io, log };
}
const refusal = async (p) => { try { await p; } catch (e) { expect(e).toBeInstanceOf(KcQtyRefused); return e; } throw new Error('expected a refusal'); };

test('check: the counts come from the LIVE reads, not from our 30-minute copy — and nothing is written', async () => {
  const { io, log } = world({ copyShop: 5, liveShop: 3 });         // two pairs sold since the copy was taken
  const r = await runKcQty({ user: { name: 'E2E' }, key: KEY, check: true, io });
  expect(r).toMatchObject({ ok: true, check: true, shopQty: 3, kcQty: 7, listings: 1, price: 297, status: 'oversell' });
  expect(log.sent).toHaveLength(0);
  expect(log.claims).toBe(0);
});

test('write: one listing, the typed count, the price left alone — recorded and released', async () => {
  const { io, log } = world();
  const r = await runKcQty({ user: { name: 'E2E', uid: 7 }, key: KEY, qty: 5, check: false, io });
  expect(r).toMatchObject({ ok: true, state: 'accepted', from: 7, to: 5, shopQty: 5 });
  expect(log.sent).toEqual([[{ model_no: 'IX8180-001', size_system: 'US', size: '8.5', qty: 5, price: 297 }]]);
  expect(log.audit[0]).toMatchObject({ dryRun: false, items: [{ kind: 'qty', from: 7, to: 5 }] });
  expect(log.audit[1]).toMatchObject({ kind: 'qty', state: 'accepted' });
  expect([log.claims, log.released]).toEqual([1, 1]);
  // 0 delists.
  const zero = world({ copyShop: 0, liveShop: 0, copyKc: 1, liveKc: [listing(1)] });
  expect(await runKcQty({ user: {}, key: KEY, qty: 0, check: false, io: zero.io })).toMatchObject({ state: 'accepted', to: 0 });
  expect(zero.log.sent[0][0].qty).toBe(0);
});

test('the writer leaves the price alone only when asked to, and still refuses while KC_SEND is off', async () => {
  const seen = [];
  const transport = async (m, p, body) => { seen.push(body); return { status: 200, json: { data: [] } }; };
  const before = process.env.KC_SEND;
  try {
    delete process.env.KC_SEND;
    await expect(kcBatchUpdate([{ model_no: 'A', qty: 1 }], { transport, skipPriceUpdate: true })).rejects.toThrow('switched off');
    process.env.KC_SEND = 'on';
    await kcBatchUpdate([{ model_no: 'A', qty: 1 }], { transport, skipPriceUpdate: true });
    await kcBatchUpdate([{ model_no: 'A', qty: 1 }], { transport });
    expect(seen.map((b) => b.skipPriceUpdate)).toEqual([true, false]);
  } finally { if (before === undefined) delete process.env.KC_SEND; else process.env.KC_SEND = before; }
});

test('refused, with nothing written: above Shopify’s LIVE count, the same count, two listings, the switch off, a line that is fine', async () => {
  const sold = world({ copyShop: 5, liveShop: 3 });                  // the page says 5; Shopify really has 3
  let e = await refusal(runKcQty({ user: {}, key: KEY, qty: 5, check: false, io: sold.io }));
  expect([e.status, e.message]).toEqual([409, expect.stringContaining('Shopify has 3')]);
  expect(e.extra).toMatchObject({ shopQty: 3, kcQty: 7 });

  e = await refusal(runKcQty({ user: {}, key: KEY, qty: 7, check: false, io: world({ liveShop: 9, copyShop: 9 }).io }));
  expect(e.message).toContain('already shows 7');                   // a "fewer on KicksCrew" line can be corrected too — but not to what it already is
  e = await refusal(runKcQty({ user: {}, key: KEY, qty: 7, check: false, io: world({ copyShop: 5, liveShop: 9 }).io }));
  expect(e.message).toContain('already shows 7');

  const two = world({ liveKc: [listing(4, 'k1'), listing(3, 'k2')] });
  e = await refusal(runKcQty({ user: {}, key: KEY, qty: 5, check: false, io: two.io }));
  expect(e.message).toContain('2 listings');

  const off = world({ sendOn: false });
  e = await refusal(runKcQty({ user: {}, key: KEY, qty: 5, check: false, io: off.io }));
  expect([e.status, e.message]).toEqual([503, expect.stringContaining('switched off')]);

  e = await refusal(runKcQty({ user: {}, key: KEY, qty: 5, check: false, io: world({ copyShop: 7, liveShop: 7 }).io }));   // synced
  expect(e.message).toContain('Only a line where');
  e = await refusal(runKcQty({ user: {}, key: KEY, qty: 2.5, check: false, io: world().io }));
  expect(e.status).toBe(400);
  for (const w of [sold, two, off]) expect(w.log.sent).toHaveLength(0);
});

test('an answer that settles nothing is reported as NOT KNOWN; a plain refusal as failed', async () => {
  const lost = world({ answer: { status: 502, readable: false, data: [], errors: [] } });
  expect(await runKcQty({ user: {}, key: KEY, qty: 5, check: false, io: lost.io })).toMatchObject({ ok: false, state: 'uncertain' });
  const no = world({ answer: { status: 422, readable: true, data: [], errors: [], message: 'bad size' } });
  expect(await runKcQty({ user: {}, key: KEY, qty: 5, check: false, io: no.io })).toMatchObject({ ok: false, state: 'failed', error: 'bad size' });
  const errs = world({ answer: { status: 200, readable: true, data: [], errors: [{ message: 'nope' }] } });
  expect(await runKcQty({ user: {}, key: KEY, qty: 5, check: false, io: errs.io })).toMatchObject({ ok: false, state: 'uncertain' });
  expect(lost.log.released).toBe(1);
});

test('who: a warehouse account cannot read or write; PH cannot write without the privilege', async ({ request }) => {
  const post = (data, role) => request.post('/api/kickscrew/qty', { headers: token(role), data });
  expect((await post({ key: KEY, check: true }, 'warehouse')).status()).toBe(403);
  const r = await post({ key: KEY, qty: 3, check: false }, 'ph_team');
  expect(r.status()).toBe(403);
  expect((await r.json()).error).toContain('Connect integrations');
  expect((await post({ key: KEY, qty: -1, check: false }, 'admin')).status()).toBe(400);
  expect((await post({ check: true }, 'admin')).status()).toBe(400);
});

test('the page: # Correct count shows the live counts and the note to verify on Shopify, and sets the count', async ({ page }) => {
  const row = { key: KEY, style_key: 'IX8180001', style: 'IX8180-001', size: '8.5', size_key: '8.5', title: 'Jordan 4 Retro OG Bred 2026 (IX8180-001)', image: null, sku: '10130805',
    shop_qty: 5, shop_price: 297, active: true, variants: 1, matched_by: null, product_ids: ['gid://shopify/Product/777'], no_pid_qty: 0, fix_products: ['gid://shopify/Product/777'], fix_variants: ['gid://shopify/ProductVariant/1'],
    status: 'oversell', kc_qty: 7, kc_price: 297, kc_lowest: false, kc_ids: ['k1'], over_by: 2, unconfirmed: 0, model_no: 'IX8180-001', send_size: null, multi: false, codes: ['IX8180-001'], can_send: false };
  await page.route('**/api/kickscrew/listings', (r) => r.fulfill({ json: { ok: true, rows: [row], summary: { listings: 1, oversell: 1, oversell_units: 2 }, sync: { state: 'idle', lastOk: { at: new Date().toISOString(), listings: 1 } }, configured: true, sendEnabled: true, auto: false, adminStore: 'e2e-store' } }));
  const calls = [];
  await page.route('**/api/kickscrew/qty', async (r) => {
    const b = r.request().postDataJSON(); calls.push(b);
    if (b.check) return r.fulfill({ json: { ok: true, check: true, key: KEY, shopQty: 4, kcQty: 7, listings: 1, price: 297, status: 'oversell' } });
    return r.fulfill({ json: { ok: true, state: 'accepted', from: 7, to: b.qty, style: 'IX8180-001', size: '8.5' } });
  });
  await loginAs(page, 'admin');
  await page.goto('/kickscrew?tab=oversell');
  await page.locator('[data-kc-row]').first().getByRole('button', { name: '# Correct count' }).click();
  const dlg = page.locator('[data-kc-count]');
  await expect(dlg.locator('[data-kc-count-note]')).toContainText('Verify the exact count on Shopify before you save');
  await expect(dlg.locator('[data-kc-count-note]')).toContainText('30 minutes');
  await expect(dlg.getByRole('link', { name: /Open this product on Shopify/ })).toHaveAttribute('href', 'https://admin.shopify.com/store/e2e-store/products/777');
  await expect(dlg.locator('[data-kc-live-shop]')).toHaveText('4');       // the live number, not the page's 5
  await expect(dlg.locator('[data-kc-live-kc]')).toHaveText('7');
  await expect(dlg.getByLabel('Correct count')).toHaveValue('4');
  await dlg.getByLabel('Correct count').fill('6');
  await expect(dlg).toContainText('Shopify has 4 right now');
  await expect(dlg.getByRole('button', { name: /Set KicksCrew to/ })).toBeDisabled();
  await dlg.getByLabel('Correct count').fill('4');
  await dlg.getByRole('button', { name: 'Set KicksCrew to 4' }).click();
  await expect(page.locator('[data-kc-fix-note]')).toContainText('count set to 4 (was 7)');
  expect(calls.filter((c) => !c.check)).toEqual([{ key: KEY, qty: 4, check: false }]);
});
