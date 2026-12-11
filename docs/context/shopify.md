# Shopify — the all-channel sales & inventory feed

Client: `api/_lib/shopify.js`. Env: `SHOPIFY_STORE_DOMAIN`, `SHOPIFY_CLIENT_ID` +
`SHOPIFY_SECRET_KEY` (renew the token — see *Getting a token*), `SHOPIFY_ACCESS_TOKEN`
(optional `SHOPIFY_API_VERSION`, default `2026-07`). Used by `api/advisor/ask.js`
(`top_sellers`, `sku_history`, `stock_status`) and `api/payout/quote.js` (liquidity).

**Shopify is the aggregator, not one channel among several.** GOAT, StockX, eBay,
TikTok, SGAPP and Kicks Crew all land here as Shopify orders with the channel attached.
That is why this replaced both the monthly CSV export and the per-platform sales pulls:
one feed, every channel, attributed. Measured on a live 7-day window:

| Channel | Orders |
|---|---|
| GOAT | 575 |
| StockX | 553 |
| SGAPP | 242 |
| eBay | 13 |
| Kicks Crew | 10 |
| TikTok | 3 |

The retired `SalesReport` CSV **was this data** — 18,686 rows against Shopify's 18,710
orders, and the same top sellers to the unit (IQ3920-001 65, IO6256-400 47,
IW3808-400 46).

## Three things that shape the code
1. **The style ID is not in the `sku` field.** That holds an internal code
   (`10101157`); the style lives in the line-item **title**, in four shapes:
   `(FB2599-011)`, `(CI1694-001 2024)`, `- IF4396-103`, and a bare `- JS3931`.
   `styleFromTitle` resolves ~92% of units. The rest genuinely have no code in the
   title (`Nike Air Max 2017 Wolf Grey`) and are returned as **`unmatched_units`** —
   reported, never folded into a style.
2. **How far back depends on the scope.** Plain `read_orders` serves 60 days and
   silently returns nothing older (measured: 55–60 back works, 70–75 doesn't). With
   **`read_all_orders`** granted the limit lifts — 180 days confirmed. `MAX_WINDOW_DAYS`
   (90) is *our* cost bound on top: this store does ~1,400 orders a week, so 180 days is
   ~36,000 orders and 140+ pages, which no chat turn should wait for.
3. **Channel names need GraphQL.** REST exposes only a numeric `app_id`;
   `channelInformation.channelDefinition.channelName` gives "GOAT", "StockX", "eBay".

## A dead token and a missing scope are different failures (2026-08-26)
They used to share one name — `not permitted` — and that name points at the scopes
screen, where a **revoked** token looks perfectly fine because the scopes *are* right.
`gql` now separates them:

| | What Shopify answers | What we say | Who fixes it |
|---|---|---|---|
| `unauthorized` | **401** `Invalid API key or access token` | Normally nothing: `gql` mints a new token and retries once (see *Getting a token*). Only if THAT fails: "rejected our access token and a new one could not be minted" | check `SHOPIFY_CLIENT_ID` / `SHOPIFY_SECRET_KEY` and that the app is still installed |
| `denied` | **200** with `Access denied for … field` | "needs the read_products / read_inventory scopes" | re-grant scopes on the existing app |

Symptom that started this: *"what is our best selling last week"* → **"I can't see that
figure right now — the sales feed is unavailable to me."** The advisor was right to
refuse (it must never substitute a zero), but the diagnosis underneath sent you to the
wrong screen. A 401 here takes out `top_sellers`, the velocity on the Payout Calculator
and the Shopify half of `stock_status` **all at once** — if all three go quiet together,
check the token before anything else.

## Shape of the calls
- `shopifySales({days})` — pages the window **once**, aggregates by style, caches 30
  min. Both `shopifyTopSellers` and `shopifyVelocity` read that aggregate, so a per-SKU
  question is free after the first fetch. A 7-day window is ~1,400 orders in ~5s.
  Returns `revenue` and `units` for the window, `styles` ranked, and **`months`** (below).
- **`months` — the monthly table (2026-09-07).** Each calendar month in the window with
  its orders, units and **revenue**, and units + revenue again **per channel**. Costs
  nothing extra: same query, same pages, bucketed from rows already fetched — the money
  was being read and thrown into an average, and `createdAt` was being read for
  `last_sold` and nothing else. Three rules live in that arithmetic:
  - **EST months, via `estDate`.** An order at 8pm EST on the 31st is that month's; a UTC
    slice files it in the next one. Fixing this also fixed `last_sold`, UTC until now.
  - **Money is summed BEFORE the unmatched-style `continue`.** A title with no style code
    is still a sale that took money — ~14% of units — and leaving the read after the
    bail-out understated every revenue figure.
  - **The oldest and newest months carry `partial: true`.** A rolling 90-day window opens
    mid-month and ends today, and a part-month printed like a full one reads as a
    collapse in trade that never happened.
- `shopifyVelocity(sku, {days})` — units sold, the **per-channel split**, sizes, average
  price, and the liquidity band the calculator's picker uses.
- `shopifyInventoryForSku(sku)` — quantities by size. Needs `read_products` /
  `read_inventory`, which are **separate grants**. Without them it returns a
  `permission` result and the advisor says the figure is unavailable. **Never a zero** —
  "none left" and "we can't see it" are opposite answers.
  - **The query term is BARE, and it has to stay bare** (`productVariants(query: "Q47101")`).
    Rule 1 above bites here too: the catalogue is mixed, and the products that actually
    hold stock carry an internal numeric variant `sku` (`10018961`) with the style code
    only in the **product title** — `adidas Retropy E5 Solid Grey (Q47101)`. A bare term
    matches on the title and finds them; measured on the live store, `sku:Q47101`,
    `product_title:Q47101` and `title:Q47101` **all return zero**. "Tightening" this to a
    field-scoped query looks more correct and silently reports no stock for everything.
    Older products whose variant sku IS the style code match either way.
  - A style with no product at all comes back `variants: 0`, which is different from a
    product whose sizes are all sold out (`variants: 13, total: 0`). Both are honest
    zeros; only the second means "we had it".
  - Callers: the advisor's `stock_status`, and `api/cart/stock.js` — the "what do we
    already hold" answer on a buying request, where this is the **listed** half and our
    own `synced_shopify = false` units are the half Shopify cannot see
    (`buy-cart.md`).

## Two rules the prompt enforces
- **Sales totals are real totals** (every channel), but give the split when it changes
  what someone would do: *"44 sold, 24 of them on GOAT"* says where to list next.
- **Stock figures always carry the disclaimer.** Shopify's inventory and our sync flags
  are not a physical count; they can be stale in both directions, and the warehouse is
  the only place to get a number worth acting on.

## Orders in real time (`api/_lib/shopify-orders-hook.js`)
Shopify tells us when an order is made or changes; before this, the two stored order copies only
caught up on a timer (order index 5 min, POIZON orders 10 min).

`orders/create` · `orders/updated` → `POST /api/shopify/webhook` → `queueShopifyOrder` → 3 s later the
queued orders are **read by id** (50 at a time) → `upsertShopifyOrderIndex` (cancellations) +, for
POIZON's, `shopifyOrdersByIds` → `upsertPoizonOrders`.

- **Read by id, never from the body.** The webhook body is REST: no app name, no channel name — the
  two things both copies are keyed on. A read by id also has no search-index lag.
- **Coalesced.** One order gets several pushes in its first seconds (created, paid, the connector's
  attributes); ids wait 3 s in a Set and are read once.
- **The timed syncs are untouched** and stay the backstop: webhooks are "at least once, usually", a
  failed read is logged and dropped, and nothing here moves their cursors or `lastAt` (so
  `shopifyIndexFresh` means what it did).
- **The server subscribes by itself** (`startShopifyOrdersHook`, 2 min after start, again every 6 h
  — Shopify drops a subscription whose endpoint kept failing). The address is the one Shopify already
  posts our stock / product webhooks to; `APP_URL` / `PUBLIC_URL` / `APP_BASE_URL` only when none is
  registered yet. Result in `app_settings.shopify_orders_hook`; log lines start `[shopify-orders-hook]`.
- **On wherever a timed order sync is on** (production by default); `SHOPIFY_ORDERS_HOOK=on|off`
  overrides. Off on a dev machine: nothing is queued and nothing is subscribed.
- **Not covered:** the sales feed (`shopifySales`: advisor, velocity, restock) is still a 30-minute
  cache — one new order would mean re-reading up to 90 days. Sold Pairs reads Shopify live on each ask.
- Tests: `e2e/shopify-orders-hook.spec.js`.

## Getting a token
Legacy custom apps were retired on 2026-01-01, so this is a **Dev Dashboard** app
("Stickballman12 AI"). Those don't hand you a `shpat_…` token in the UI — you get a
Client ID and secret and exchange them:

```
node scripts/shopify-auth.mjs           # writes SHOPIFY_ACCESS_TOKEN into .env
node scripts/shopify-auth.mjs --print   # show it, for Railway
node scripts/probe-shopify.mjs          # verify the whole chain
```

`SHOPIFY_SECRET_KEY` is accepted as well as `SHOPIFY_CLIENT_SECRET` — the dashboard
calls it one thing and people type the other.

### The token renews itself (2026-10-08)
A client-credentials token **expires after 24 hours** (`expires_in: 86399`) — Dev Dashboard
apps don't get permanent `shpat_` tokens. So `gql` renews it:
- It uses the token it has — `SHOPIFY_ACCESS_TOKEN`, or the one it last minted — **until
  Shopify refuses it** (401). It never replaces a working token early (owner's call).
- On a 401 it exchanges `SHOPIFY_CLIENT_ID` + `SHOPIFY_SECRET_KEY` for a new token, keeps
  it in memory, and retries the request once. A 401 means Shopify never ran the request,
  so retrying a mutation is safe. Concurrent 401s share one exchange. Log line:
  `[shopify] access token was refused — minted a new one…`.
- A minted token lives in memory only; after a restart the env token is tried first,
  and an expired one costs one 401 + one exchange.
- With the client id + secret set, `SHOPIFY_ACCESS_TOKEN` is **optional** — nothing needs
  pasting into Railway again. `shopify-auth.mjs` is now only for local poking around.

**The app must be INSTALLED on the store before the exchange works**; otherwise Shopify
answers `app_not_installed`, which is a clear error but an easy one to misread as bad
credentials. Scope changes need a new **Release** and then manual approval on the store —
they are not applied automatically. Releasing alone is NOT enough, and the store's app
page (Settings → Apps → Stickballman12 AI) shows **no** "update permissions" banner: what
worked on 2026-10-08 for `write_products` was opening
`https://<store>.myshopify.com/admin/oauth/install?client_id=<SHOPIFY_CLIENT_ID>` as the
owner and approving. Check the app page's **Edit** column (Products ✓), or
`GET /admin/oauth/access_scopes.json` with the token.

## Webhooks refused with a 401 (2026-11-06)
The app has two client secrets (Old Aug 22, New Aug 25). Shopify signs webhooks with the **oldest unrevoked**
one, and either one still mints tokens, so the sales feed kept working while every webhook was refused.
- `shopifyWebhookValid` accepts any of `SHOPIFY_WEBHOOK_SECRET`, `SHOPIFY_SECRET_KEY`, `SHOPIFY_CLIENT_SECRET`.
- **Fix without revoking:** put the Old secret in `SHOPIFY_WEBHOOK_SECRET` on Railway. Revoking Old also works, but
  it can't be undone, and Shopify can take up to an hour to switch to the new secret.
- A refused call logs `[shopify/webhook] refused bad signature: topic= shop= api= sub= id= signed= bytes=` (capped at
  200 lines an hour). Read `railway logs --filter "refused bad signature"`.
- Shopify deletes an Admin API subscription after 8 consecutive failures, and `PRODUCTS_UPDATE` was found missing.
  **Re-register Shopify webhooks** on SHEIN Listings puts back what's missing. It stays on the page once registered and
  needs an admin or `connect_integrations`.
