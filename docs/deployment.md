# Deploying Closemark

Closemark ships as **one Node 24 process** that serves the built site and every
API from the same origin:

| Route | Served by |
| --- | --- |
| `/`, `/markets/*`, `/feed`, … | built Vite site from `dist/`, with SPA fallback |
| `/api/health` | liveness plus a readiness body |
| `/api/news` | [`server/news.mjs`](../server/news.mjs) (CoinDesk, Cointelegraph, Fed RSS) |
| `/api/v1/deadline/*` | the live quote/fill service, or honest draft terms |
| `/api/v1/markets/history` | `node:sqlite` sample store + background sampler |

Because the site and the APIs share an origin there is no CORS setup, no
`VITE_` API URL to keep in sync, and one URL to hand to a reviewer. The entry
point is [`server/production.mjs`](../server/production.mjs).

## Why not a static host alone

- `/api/news` would work as a serverless function (it is how `api/news.mjs`
  runs on Vercel), but
- the deadline service needs a **long-lived process**, a **persistent quote
  store** and a **maker keypair** that must never reach the browser, and
- the price chart needs a **persistent sample store** plus a background
  sampler; a serverless function keeps neither between requests.

A static-only deploy therefore shows the site without futures and without
chart history. Vercel can still host the frontend later, but then the deadline
API needs `CLOSEMARK_ALLOWED_ORIGIN` and the site needs the API's URL baked in
at build time.

## Local production check

```sh
npm ci
npm run build
PORT=8080 npm start          # http://localhost:8080
```

This is the exact process the host runs. On a fresh checkout with no
`.keys/maker.json` you should see:

| Request | Expected |
| --- | --- |
| `GET /` | `200`, HTML, gzip |
| `GET /markets/fed-rate-cut` | `200`, the SPA entry (deep links work) |
| `GET /api/health` | `200`, `deadline.state: "draft"`, `configured: false` |
| `GET /api/v1/deadline/series/fed-cut-dec-2026-devnet-v1` | `200`, real draft terms |
| `POST /api/v1/deadline/quotes` | `409 SERIES_NOT_OPEN` |
| `GET /api/v1/deadline/positions` | `501 POSITIONS_UNAVAILABLE` |
| `GET /api/v1/markets/history?pool=…` | `200`, `items: []` until samples exist |
| `GET /assets/unknown.js` | `404` (hashed assets never fall back to HTML) |
| `GET /api/unknown` | `404` JSON |

It also rate-limits per caller: 30 writes and 120 reads per minute, with
`429` and `retry-after`. Two limits apply because devnet RPC reads are the
scarce resource.

## Railway (free, no card)

Railway's Free plan costs $0, needs no credit card, includes $5 of usage a
month and allows one 0.5 GB volume per project — enough for both stores. The
catch is that a free service **sleeps when idle**, so the first visit after a
quiet period takes ~30–60 s to wake.

1. Push the repo to GitHub, then Railway → **New Project → Deploy from GitHub
   repo**. [`railway.json`](../railway.json) selects the Dockerfile and puts the
   health check on `/api/health`.
2. **Variables** (Settings → Variables):
   - `CLOSEMARK_DEADLINE_CONFIG=backend/deadline/fed-series.devnet.live.json`
   - `CLOSEMARK_QUOTE_STORE=/var/data/deadline-quotes.sqlite`
   - `CLOSEMARK_MARKET_DB=/var/data/market-history.sqlite`
   - `CLOSEMARK_MAKER_KEYPAIR_JSON` — the one-line array from `.keys/maker.json`
   - `CLOSEMARK_DEVNET_RPC_URL` — your devnet RPC (optional but recommended)
   Leave `PORT` alone; Railway injects it and the server binds `0.0.0.0`.
3. **Volume**: add one volume mounted at `/var/data` (0.5 GB on Free). Reuse the
   two store paths above, or the service will write to the container's
   ephemeral filesystem and forget quotes on every redeploy.
4. Open the generated `*.up.railway.app` URL and check
   `/api/health` → `deadline.state: "live"`.

Render's equivalent needs a paid Starter plan for the disk, so Railway Free is
the cheaper path if a card is a blocker. Everything else in this document
applies identically: the same environment variables, the same limits, and the
same rule that production never simulates a fill.

## Render

[`render.yaml`](../render.yaml) is a blueprint for a **Docker** web service on
the **Starter** plan with a 1 GB persistent disk at `/var/data`.

1. Push the repo (the blueprint reads it from GitHub).
2. Render Dashboard → **New → Blueprint** → pick the repo.
3. Render prompts for the two `sync: false` secrets:
   - `CLOSEMARK_MAKER_KEYPAIR_JSON` — the 64-byte secret-key array from
     `.keys/maker.json`, on one line. Leave it empty to deploy an honest
     draft-only site.
   - `CLOSEMARK_DEVNET_RPC_URL` — a devnet RPC URL you are allowed to use. The
     public endpoint works but rate-limits bursts.
4. Deploy. The first Docker build installs dependencies, builds the site and
   starts `server/production.mjs`; `npm start` is the same command.

Notes that matter:

- **Free tier is not enough.** It sleeps after idle (a ~50 s cold start for the
  first visitor) and does not allow disks, so quotes and chart history would be
  lost on every restart. Use Starter or above.
- **The disk is the state.** `/var/data/deadline-quotes.sqlite` holds quote
  reservations and `/var/data/market-history.sqlite` the chart samples. Both
  are set in `render.yaml`; without them a restart forgets open quotes.
- **Health checks are liveness only.** `/api/health` returns `200` while the
  process is up and reports `deadline.state` plus `ok` in the body. A devnet
  RPC outage marks the body `ok:false, deadline.state:"unavailable"` instead of
  failing the check, so Render does not restart-loop on someone else's outage.
- **Docker builds do not receive service environment variables on Render.**
  The `VITE_*` build args declared in the [`Dockerfile`](../Dockerfile) stay
  empty there. That is fine with the defaults (public devnet RPC, same-origin
  APIs). Bake a custom RPC with `.env.production`, or use the build args on a
  host that supports them.
- `autoDeploy: true` redeploys every push to the tracked branch.

### Environment variables

| Variable | Needed | Meaning |
| --- | --- | --- |
| `PORT`, `HOST` | platform | Bind address. Defaults `8080` / `0.0.0.0`. |
| `CLOSEMARK_DIST` | no | Built asset directory. Default `./dist`. |
| `CLOSEMARK_DEADLINE_CONFIG` | for futures | Live terms JSON. Default in the blueprint: `backend/deadline/fed-series.devnet.live.json`. |
| `CLOSEMARK_MAKER_KEYPAIR_JSON` | for futures | 64-byte secret-key array on one line. Preferred on a host. |
| `CLOSEMARK_MAKER_KEYPAIR` | local | Path to that array, e.g. `.keys/maker.json`. |
| `CLOSEMARK_QUOTE_STORE` | yes in production | SQLite file. Blueprint: `/var/data/deadline-quotes.sqlite`. |
| `CLOSEMARK_DEVNET_RPC_URL` | recommended | RPC for the service, the sampler and the browser (proxied at `/api/rpc`, so the key stays server-side). |
| `CLOSEMARK_SOLANA_RPC_URL` | optional | A **public** RPC the browser may call directly, served at `/runtime-config.js`. Only for endpoints without a secret. Overrides the proxy. |
| `CLOSEMARK_MARKET_DB` | yes in production | Chart sample SQLite file. Blueprint: `/var/data/market-history.sqlite`. |
| `CLOSEMARK_MARKET_SAMPLER` | no | `0` disables background sampling. |
| `CLOSEMARK_SAMPLE_POOLS` | no | Comma-separated pools; defaults to `MARKET_CATALOG`. |
| `CLOSEMARK_MARKET_HISTORY_ALLOWED_ORIGIN` | no | CORS origin for the history route if the site is elsewhere. |
| `CLOSEMARK_ALLOWED_ORIGIN` | no | CORS origin for the deadline API if the site is elsewhere. |
| `CLOSEMARK_DISABLE_LIVE_SERIES` | no | Dev server only; keeps the draft view. |

The browser's RPC comes from `/runtime-config.js`, generated at boot from
`CLOSEMARK_SOLANA_RPC_URL`; it falls back to `VITE_SOLANA_RPC_URL` and then the
public devnet endpoint. Set it on the host and reload — no image rebuild — which
matters when the public endpoint rate-limits your visitors.

### A dedicated RPC (OrbitFlare or similar)

The public `api.devnet.solana.com` endpoint throttles by IP and is shared with
everyone else on the internet, so a busy page or a background sampler will hit
`429`s. One variable fixes both sides:

| Variable | Used by |
| --- | --- |
| `CLOSEMARK_DEVNET_RPC_URL` | Quote pricing, position reads, the chart sampler **and** the browser, via the `/api/rpc` proxy. |

OrbitFlare's devnet endpoint is `https://devnet.rpc.orbitflare.com?api_key=ORBIT-…`
(their license keys look like `ORBIT-XXXXXX-NNNNNN-NNNNNN`). Two things to set up
on their side:

- **Authentication mode → API Key Only.** The default is an IP whitelist, and
  Railway's egress IP is not stable, so whitelisted mode fails with
  `-32404 IP not whitelisted`. API-key mode is what a hosted service needs —
  which makes the key a secret, not a public value.
- **Free plan is 10 RPS / 1 TPS.** The sampler uses about 0.4 RPS; a page load is
  a handful of reads. Fine for a demo, tight beyond it.

Because the credential sits in the URL, it must never reach the browser. When
`CLOSEMARK_DEVNET_RPC_URL` is set, `/runtime-config.js` advertises
`{"solanaRpcProxy":"/api/rpc"}` instead of an endpoint, and the page calls
`POST /api/rpc` on its own origin. The server attaches the key, caps bodies at
64 KB, accepts only JSON-RPC, and limits each caller to 40 calls per 10 seconds.
Upstream errors are returned generically so the credential cannot leak in a
message.

Set `CLOSEMARK_SOLANA_RPC_URL` instead only if the endpoint is genuinely safe to
publish (no key, or a domain-restricted key). It is emitted verbatim in
`/runtime-config.js` and takes precedence over the proxy.

**Diagnosing a failing provider.** A `502 {"code":"RPC_UNAVAILABLE"}` comes from
the proxy itself: the outbound request never completed, so the host is wrong,
unresolvable, or unreachable — an authentication problem looks different (an
HTTP `403` with `-32404`, passed through unchanged). At boot the server probes
the endpoint once and logs the reason, and `/api/health` reports it:

```json
"rpc": { "configured": true, "browser": "proxy",
         "lastError": "ENOTFOUND", "lastOkAt": null, "fallback": false }
```

`ENOTFOUND` is a bad hostname (the dashboard URL pasted instead of the RPC URL,
or a missing `https://`); `ECONNREFUSED`/`UND_ERR_CONNECT_TIMEOUT` is a blocked
or filtered connection; `HTTP_403` is the license's auth mode or region list.
The value is never printed, because the URL carries the key.

The same cause reaches further than the browser: the quote service, position
reads and the chart sampler all use `CLOSEMARK_DEVNET_RPC_URL`, so a wrong value
fails those with "could not reach the configured RPC endpoint (CODE)" and stops
chart samples. To check the endpoint from the host that actually uses it:

```sh
curl -s https://<host>/api/rpc/diag
# {"configured":true,"ok":true,"status":200,"slot":412345678,"ms":84,"code":null}
```

It sends one `getSlot` through the same path the server uses and reports the
failure code, never the URL. Removing the variable and redeploying returns
everything to the public devnet RPC — rate-limited, but working.

While the provider is unreachable the proxy retries once against the public
devnet RPC so pages still refresh, and `rpc.fallback` reads `true`. That is the
same chain and the same data, only slower and rate-limited; it is a safety net,
not a substitute. Set `CLOSEMARK_RPC_FALLBACK=0` to fail hard instead.

`VITE_SOLANA_RPC_URL` remains a build-time fallback; a runtime variable needs no
rebuild, which matters when the public endpoint rate-limits your visitors.

When the browser RPC is `429`-limited, the app raises `DevnetRateLimitError` and
backs off instead of retrying per component; a dedicated endpoint removes both
the error and the cooldown pause before trades.

`VITE_` variables are **public** and baked at build time:
`VITE_SOLANA_RPC_URL`, `VITE_DEADLINE_API_URL`, `VITE_MARKET_HISTORY_URL` and
`VITE_VERCEL_ANALYTICS=1`. Leave the first three unset on a single-service
deploy; the app then uses its defaults and relative API paths. `@vercel/analytics`
is only rendered when `VITE_VERCEL_ANALYTICS=1`, so it is inert elsewhere.

## Turning futures on

The checked-in terms are `status: "live"` with a Dec. 7, 2026 observation
window, 10 contracts per quote, a 10 mUSDC reservation cap and a 5¢ maker
buffer. The service still quotes nothing until the maker key is present and
funded.

```sh
# 1. Read-only preflight against the same terms the service will use.
npm run deadline:devnet:check -- --terms backend/deadline/fed-series.devnet.live.json
# must print checks-passed

# 2. Fund execution.maker with mUSDC for the cap plus rent, and devnet SOL for fees.
# 3. Put the keypair in the host secret (one line, no quotes):
tr -d '\n' < .keys/maker.json

# 4. Deploy, then confirm the mount:
curl -s https://<host>/api/health | jq .deadline
#   { "state": "live", "configured": true, "maker": "BabRy…" }
```

If the key is missing, malformed or points at a different wallet, the site
stays in draft: terms are readable, quotes return `409 SERIES_NOT_OPEN`. The
production entry never simulates a fill — simulation is compiled into
`vite dev` only.

## Known limitations after deploy

- **Early close needs the upgraded escrow.** The deployed devnet program
  `6ufY…` predates the close instruction, and its upgrade authority
  (`GGr1oho…`) is not in this repo. Until someone with that authority runs the
  upgrade, the service preflights a close, finds no support and answers
  `409 CLOSE_UNAVAILABLE`; every other futures action works.
- **Positions come from this service's quote store.** `GET /positions` indexes
  fills this instance issued and then reads each escrow account on chain. A
  fresh disk cannot discover positions opened elsewhere; that needs an
  indexer.
- **Settlement and claims are not served.** A designated resolver settles
  through the escrow CLI; claims and refunds are prepared by
  `POST /positions/:address/claim-transaction` / `refund-transaction`, and the
  frontend's proposed `/claim` routes are not mounted.
- **Chart history starts when the sampler starts.** A PREDICT pool has no
  history endpoint, so there is no backfill; a long-idle free instance or a
  reset disk starts the chart over.
- **Devnet only.** Balances are mUSDC on Solana devnet, not money. No
  production keypair, RPC secret or `.keys/` content belongs in the image or
  the repo.

## Demo data

`/matches` and `/matches/:id` are the legacy screens re-themed to event
markets. They are labelled **sample market · demo data** in the UI and read
from [`mock/index.ts`](../mock/index.ts). They exist to show the intended
product; they never quote a live price or claim an on-chain settlement. The
live Fed experience is `/markets/fed-rate-cut`.
