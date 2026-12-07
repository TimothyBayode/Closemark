# Closemark agent handover

## Ownership and product

**Timothy owns the frontend.** Teammate agents should work on the Solana program, backend services, CLI tools, data and integration tests. Leave routes, pages, components, styles, browser wallet hooks and browser trading modules to Timothy—including `pages/Markets.tsx`, `components/markets/`, `hooks/use-devnet-wallet.ts`, and `lib/predict-market.ts`. Agree on API inputs, responses and errors with him so he can connect the UI. The legacy football screens still use TxLINE and `mock/`; keep those dependencies working and out of the new market data.

Closemark is a **public exchange for trading real-world event odds on Solana**. A funded wallet takes a position against available liquidity directly from the market. Counterparty selection and matching happen through the exchange; sharing an invite or finding another trader is not part of the product.

- **PREDICT spot:** Users buy or sell YES/NO outcome tokens. The named event source determines the verdict; each winning token redeems for one unit of collateral.
- **Closemark deadline future:** The first derivative is a fully collateralized, dated contract with a perp-style interface. `Long · Odds Up` gains when the YES price rises; `Short · Odds Down` gains when it falls. Both sides use the same YES price. The contract settles against the price over a scheduled window, which can end before the event resolves. PREDICT supplies the reference price and spot execution; Closemark futures use their own collateral. Funding, leverage, liquidations, a secondary order book and a separate verdict-settled derivative are outside the current MVP.

## What works — verified on Dec. 1, 2026

| Area | Status and where to look |
| --- | --- |
| Fed rate-cut market | The [PREDICT devnet reference pool](https://explorer.solana.com/address/4agFD9gMMkMZQxnJQZY5LSf5wyzgQgisG3Eanj1J4Qeq?cluster=devnet) asks whether the Fed will cut rates in December 2026. Use this pool for integration tests. |
| Browser spot trading | `/markets` lists selected PREDICT devnet pools from `lib/market-catalog.ts`. Each card opens a dedicated `/markets/:slug` page with live marks and a Wallet Standard YES/NO trade ticket bound to that pool. The Fed page is `/markets/fed-rate-cut`. The [NO buy](https://explorer.solana.com/tx/6m8XjSoq9XrTngkBHyKDGQkrVvSCuQJWZH6bRoKKh8MwV7KEXLNgsahV77xXupxKWrAcbecRTYZDtdsELwPJGbp?cluster=devnet) and [YES sale](https://explorer.solana.com/tx/4eRbnXqiiDJfhLrVsvbSf55c7mDvcNoDk9fbGiUSur6eYVM58PU61z65o2yNj1z5prfB9gRya3?cluster=devnet) are Fed pool trade receipts. |
| Deadline panel | The page shows a countdown, collateral, payout and P&L calculator, plus a link to the verified round. Its Dec. 4 schedule (13:29 UTC cutoff, 13:30–13:35 UTC observation) is a **preview**. Public futures quotes and fills are pending. |
| Deadline escrow | [Deployed on devnet](https://explorer.solana.com/address/6ufYtSkbXJmPu6Eq2y8qs3PXX9Z7ch9oXa9ABKx1hb2s?cluster=devnet) with a fully funded match, resolver-attested settlement, refunds and once-only claims. The [early-close upgrade](programs/deadline-escrow/README.md#early-close-upgrade) is implemented and locally tested; the deployed program still needs the upgrade. |
| End-to-end escrow proof | The [devnet position](https://explorer.solana.com/address/2BvcMAcajTwcqGKwatkkCmQRPucGKMKXDjfQNuwc5Dm6?cluster=devnet) matched 100 contracts, locked 100 mUSDC and settled from a five-minute PREDICT window at 44.2486¢. The long received 44.2486 mUSDC, the short 55.7514 mUSDC, and the vault returned to zero. [Saved observations](programs/deadline-escrow/fed-devnet-observations.json) reproduce the mark and on-chain hash. The [escrow README](programs/deadline-escrow/README.md) links all receipts. |

`scripts/deadline-devnet.cjs` is the two-wallet **protocol test** used for that proof. It loads both test keys, pays from the long wallet and uses that wallet as resolver. The public flow must clear against available liquidity and designate a separate resolver. The test wallet fills, escrow receipts and CLI output are integration evidence, not user traction.

## Known issues

- [Spot trade fails with "The wallet changed the transaction"](docs/issues/spot-trade-signature-mismatch.md): the legacy signer compares compiled account permissions so Phantom fee adjustments work with PREDICT's token-account setup. The regression test covers YES and NO buys and sells.

## Next backend work

### 1. Public futures quotes and fills — first priority

Start with one Fed series and a funded devnet market maker that automatically takes the other side. Reuse the deployed escrow and transaction builders in [`scripts/lib/deadline.cjs`](scripts/lib/deadline.cjs). The current `open` needs signatures from the long, the short, and the fresh position account; the trader supplies only their wallet signature. Use the funded maker as the counterparty and keep its key on the server.

The [backend quote/fill API](backend/deadline/quote-fill-api.md) implements fee-aware pricing and a wallet-authenticated tester pilot through a trusted proxy. The [acceptance command](backend/deadline/quote-fill-api.md#funded-devnet-acceptance) checks both finalized fills and their mUSDC transfers. Pilot terms start from the checked-in draft; the existing devnet mount below is separate and cannot run approved pilot terms. Agree and preflight executable terms, run the funded acceptance check, and connect Timothy's UI before calling it launched.

- Agree on the reference pool, program, resolver, cutoff, observation and refund timestamps, fee payer and funded size limits before quoting. The reference pool must stay open beyond the observation window. Keep the page's preview schedule and the executable series distinct until those terms are agreed.
- Give Timothy an interface for market terms and available size, firm quotes (side, quantity, integer entry price, collateral, expiry), the exact transaction to approve, and fill status (position address, transaction signature, confirmation or error). Encode token amounts as integer base units across this boundary.
- Bind a quote to the trader and exact transaction. Have the trader sign first; before the maker co-signs and submits, verify the message and trader signature, then recheck quote expiry, cutoff and available maker collateral. Build and validate the intended devnet instruction set on the server. Keep a stable position address for each quote and check its on-chain status before retrying so a dropped response cannot create a second fill. Handle competing quotes without overcommitting collateral.
- Acceptance: a funded wallet can get an executable quote and open either side without arranging a match. Verify the on-chain position and both collateral transfers, rejection of expired or altered quotes, and safe retries. The whole-position early-close path can be exercised on devnet after the escrow upgrade.

### 2. Separate resolver and settlement evidence

Once the shared series terms are agreed, this can be built in parallel with quoting. Reuse `readPredictMarket` in [`scripts/lib/devnet.cjs`](scripts/lib/devnet.cjs) and `calculateTwap`, `settleInstruction`, `refundInstruction` and `claimInstruction` in [`scripts/lib/deadline.cjs`](scripts/lib/deadline.cjs).

- Collect and persist confirmed pool samples by window without depending on a browser session. The proven settings are a five-minute window, sampling about every 15 seconds, at least two contributing observations, a 40-second maximum coverage gap and at least five tokens in each time-adjusted reserve. Use confirmed block timestamps and round the time-weighted average down to one micro-mUSDC. Use the same observations for positions with the same reference and window.
- Settle once with the independently designated resolver after the window ends and before the refund deadline. Publish the observation data and the settlement signature; hash the canonical observation JSON used to substantiate each payout. The program verifies the resolver, timing, price bounds, and payout rules; the resolver attests to the observations. Surface stale or insufficient data so the position can take the permissionless refund path after grace (90 seconds in the test).
- Give Timothy chain-backed position status, collateral, payout/claim status and links to evidence and receipts. Claiming is a wallet-signed action. Verify that restarting the resolver, resuming an interrupted round or retrying a claim cannot settle or pay twice.

### 3. One sourced event and measurable PREDICT activity

- Start with the [Dec. 4 U.S. jobs report](https://www.bls.gov/schedule/news_release/empsit.htm) ahead of the [Dec. 9 Fed decision](https://www.federalreserve.gov/newsevents/2026-december.htm). Give the UI a source URL, scheduled or actual publication time, and observed price moves with timestamps. Treat timing as context; don't attribute a trade to a headline without evidence. Broader alerting and cross-venue comparison can follow the end-to-end demo.
- Verify who controls market resolution and use agreed event rules when selecting a public demo pool. Report distinct trading wallets, confirmed PREDICT swaps, collateral volume and fees attributable to Closemark. Label the cluster and mUSDC, and confirm whether Spark counts devnet activity. Keep demo transactions and futures fills separate from user activity on the pm-AMM.

## Deployment

`npm start` runs [`server/production.mjs`](server/production.mjs): one Node 24 process serving `dist/` plus `/api/health`, `/api/news`, `/api/v1/deadline` and `/api/v1/markets/history` on one origin. [`Dockerfile`](Dockerfile) plus either [`railway.json`](railway.json) (Railway Free, no card, 0.5 GB volume) or [`render.yaml`](render.yaml) (Render Starter, 1 GB disk) deploy it. Full setup, env vars and limitations: [docs/deployment.md](docs/deployment.md).

- The maker key comes from `CLOSEMARK_MAKER_KEYPAIR_JSON` (a one-line 64-byte array) in the host's secret store, or from `CLOSEMARK_MAKER_KEYPAIR` locally. With no key the API serves real draft terms, `409 SERIES_NOT_OPEN` for quotes and `501` for positions; production never simulates a fill.
- The disk holds `CLOSEMARK_QUOTE_STORE` and `CLOSEMARK_MARKET_DB`. Without them a restart forgets reservations and chart samples.
- `/api/health` is liveness only (always `200` while the process runs) and reports `ok` plus `deadline.state` in the body, so an RPC outage cannot restart-loop the host.
- Render does not pass service env vars into the Docker build, so the `VITE_*` build args stay empty there. Defaults use the public devnet RPC and relative API paths; bake anything else with `.env.production`. `@vercel/analytics` renders only when `VITE_VERCEL_ANALYTICS=1`.
- Not deployed yet: early close (the deployed escrow needs the upgrade), chain-wide position discovery, and wallet-signed claims. See the limitation list in the deployment doc.

## Contract and repo conventions

- For `N` contracts entered at YES price `p`, the long escrows `N × p` and the short `N × (1 − p)`. At settlement mark `m`, they claim `N × m` and `N × (1 − m)` respectively. At 100 contracts, 60¢ entry and 52¢ settlement, their deposits are 60/40 mUSDC and payouts are 52/48. Use integer base units (six decimals) and complementary amounts so amounts always sum to the escrow. A refund returns the original deposits.
- Use Solana devnet for demos. Check the RPC cluster and mint together: PREDICT uses the same program ID on mainnet and devnet. `VITE_` variables are public. Keep signing keys, RPC secrets and generated artifacts out of the browser and repo. The PREDICT faucet supplied mUSDC but no SOL in our test; fund fee-paying devnet wallets separately when needed.
- Start with the [PREDICT builder kit](https://predict-pm-amm.dev/hackathon.md), [SDK reference](https://predict-pm-amm.dev/llms.txt) and [quote helpers](https://predict-pm-amm.dev/helpers/pm-amm-helpers.ts). Use fees and time-adjusted reserves for executable quotes. Show the reference price and executable entry separately.

## Reproduce and submit

The verified environment was Node 24 and Agave 4.4.2 with `cargo-build-sbf`. Run from the project root:

```sh
npm ci
npm run build
cargo build-sbf --manifest-path programs/deadline-escrow/Cargo.toml -- --locked
npm run test:deadline
npm run predict:devnet
```

The production build and all five escrow tests passed, including settlement price changes, duplicate claims, refunds, atomic funding and TWAP validation. `npm run predict:devnet` only quotes; use `--swap` to submit real devnet test trades. See the [escrow README](programs/deadline-escrow/README.md) for `npm run deadline:devnet` and reproduction commands. Use `npm run dev` and open `/markets` to see the current page.

## Frontend routes and the news route

`/markets` is the landing page; `/feed` is News (headlines matched to open pools), `/discussions` is trader discussion, and `/markets/:slug` is a market page. The legacy `/matches` routes still render from `mock/`.

News is read from the CoinDesk, Cointelegraph and Federal Reserve RSS feeds by [`server/news.mjs`](server/news.mjs). Those feeds send no CORS headers, so the browser calls `/api/news`: in development `vite.config.ts` mounts that route on the dev server, and in production [`api/news.mjs`](api/news.mjs) is the serverless handler. Headlines are cached five minutes server-side and tagged to catalog markets by keyword in `lib/market-news.ts`, which also holds the saved headline set the page falls back to when the route is unreachable. OrbitFlare supplies RPC and streaming, not editorial news — keep that distinction if the news source changes. If the backend takes this over, keep the response shape (`items[]` with `title`, `url`, `source`, `publishedAt`, `summary`, `markets`, `topics`, plus `fetchedAt`).

## Wallet connection and header auth

One wallet connection is owned by `WalletProvider` in [`contexts/wallet-context.tsx`](contexts/wallet-context.tsx); [`hooks/use-devnet-wallet.ts`](hooks/use-devnet-wallet.ts) re-exports it under the name the trade tickets already use, so connecting in the header also enables the spot and deadline tickets.

- Wallets are detected with Wallet Standard; only wallets that can sign legacy Solana devnet transactions are offered.
- Authentication is the wallet's own authorization — no backend session and no sign-in signature. The header shows only **Connect wallet** until an account is connected, then the bell, avatar and account menu.
- The connected wallet's name is remembered in `closemark.wallet` and silently reconnected on reload; **Disconnect wallet** in the account menu clears it and returns the header to the connect button.
- Any wallet logic shared with a new page should read `useWallet()`/`useDevnetWallet()` rather than creating another connection.

## Pending frontend handoff: spot portfolio

Rewire [`pages/Portfolio.tsx`](pages/Portfolio.tsx) to show the connected wallet's **PREDICT spot holdings on Solana devnet**. Replace the mock `fetchPortfolio()` results, prediction tabs and mock stats with one row per market in [`MARKET_CATALOG`](lib/market-catalog.ts): market title linked to `/markets/:slug`, **YES shares**, and **NO shares**. Include markets with zero shares and keep balances visible after a market closes or resolves.

- Read the account from [`useDevnetWallet()`](hooks/use-devnet-wallet.ts). The page is read-only and uses the existing header connection. Refresh on page entry and wallet changes, clear the previous wallet's holdings immediately on switch or disconnect, and ignore any old wallet's response that arrives later. Show a connect prompt when disconnected.
- Reuse `readPredictMarkets()` in [`lib/predict-market.ts`](lib/predict-market.ts) to get each pool's `mints.yes` and `mints.no`. Follow `readSpotBalances()` for the wallet's associated token accounts; batch the catalog's outcome-account reads with `getMultipleAccountsInfo` on the same confirmed devnet connection. Keep amounts as bigint base units and display with `formatTokenAmount()`.
- A confirmed missing token account means **0 shares**. A missing market read or RPC failure means **unavailable**, with a way to refresh. Holdings are token quantities. Deadline futures positions and the legacy `/matches` screens stay separate.
- Acceptance: after confirmed YES/NO buys and sells on the Fed market, Portfolio matches the spot ticket's wallet balances. Check an empty wallet, a wallet switch/disconnect during a fetch, and an RPC failure.

## Deadline future frontend wiring

The long/short ticket is built against the contract in [`backend/deadline/quote-fill-api.md`](backend/deadline/quote-fill-api.md) and reads `VITE_DEADLINE_API_URL` (default `/api/v1/deadline`).

- [`lib/deadline-quote.ts`](lib/deadline-quote.ts) holds the `Series`/`Quote`/`Fill` types, the fetch client, and the plain-language copy for every documented error code. Amounts stay integer base-unit strings across the boundary.
- [`hooks/use-deadline-series.ts`](hooks/use-deadline-series.ts) polls the series; [`hooks/use-deadline-trade.ts`](hooks/use-deadline-trade.ts) runs guard → quote → sign → submit → poll, re-posting the same quote ID and signed bytes on retry so a dropped response cannot open a second position.
- [`components/markets/deadline-contract.tsx`](components/markets/deadline-contract.tsx) renders terms from the series (never module constants), the ticket, fill status and positions. `/markets` shows a per-market futures strip, and news cards link to `/markets/<slug>?side=long|short`.
- The dev server answers `GET /api/v1/deadline/series/:id` with the real draft config via [`server/deadline-draft.mjs`](server/deadline-draft.mjs) and refuses quotes with `409 SERIES_NOT_OPEN`. When the local live terms and maker keypair exist — or `CLOSEMARK_DEADLINE_CONFIG`/`CLOSEMARK_MAKER_KEYPAIR` are set — it mounts the real service instead ([`server/deadline-service.mjs`](server/deadline-service.mjs)); see “Running a live series” below.
- The service quotes a series only when its terms are `status: "live"` with an approved schedule, a funded maker keypair and a distinct resolver. The checked-in default terms remain `status: "draft"`, and a checkout without `.keys/maker.json` keeps the draft view, so a fresh clone still shows the draft terms and a **simulated** series ([`lib/deadline-sim.ts`](lib/deadline-sim.ts)) that prices off the live PREDICT mark. Simulation builds and signs nothing; every simulated number is labelled. It is compiled in only for `vite dev` or `VITE_DEADLINE_SIM=1`, so a production build cannot show a simulated fill.
- [`lib/deadline-freshness.ts`](lib/deadline-freshness.ts) is the single gate for "can a quote be issued now?": series state, schedule, capacity, and whether a 30-second quote still clears the cutoff. The ticket, the `/markets` futures strip and the news cards all read it, so a headline's Long/Short chips are disabled whenever the series is a draft, closed, or too close to its cutoff.
- Each position card on `/markets/:slug` shows the entry YES price, the current mark, size, collateral and unrealised P&L. The P&L is `quantity × (mark − entry)` for a long and `quantity × (entry − mark)` for a short, priced from the live series' `referenceYesPriceBaseUnits` and labelled *unrealised* with the mark's timestamp. A settled position uses its settlement mark; a refunded one is flat. If the mark is unavailable the card hides P&L rather than inventing one; mUSDC is never relabelled as real dollars.
- `GET /positions?trader=<address>&seriesId=<id>` is **served** by the live mount: [`backend/deadline/positions.cjs`](backend/deadline/positions.cjs) indexes the quote store for that wallet's submitted and confirmed openings, then reads each escrow account on chain. `openedAt` is the quote issue time; the service keeps the close signature for its confirmed closes, but does not record the independent resolver's settlement signature or time. [`hooks/use-deadline-positions.ts`](hooks/use-deadline-positions.ts) polls the list every 15 s. The API contract is in [`backend/deadline/positions-read-api.md`](backend/deadline/positions-read-api.md).
- **Close position** requests a [firm exit quote](backend/deadline/quote-fill-api.md#early-close) for an open position before the observation window ends. The trader reviews exit price, payout and P&L, then signs once. The same transaction closes and pays both wallets; confirmation stays pending until finality. The devnet deployment must support the close instruction before the service returns a quote.
- Claims after scheduled settlement still use the [independent resolver and payout tooling](backend/deadline/integration-guide.md#independent-resolver-and-payouts). The service prepares unsigned payouts at `POST /positions/:address/claim-transaction` / `refund-transaction`, while the frontend's proposed `/claim` and `/claim/fill` routes are not served. Early closes from the quote service pay automatically.
- [`components/markets/settlement-evidence.tsx`](components/markets/settlement-evidence.tsx) re-derives the verified Fed round from [`programs/deadline-escrow/fed-devnet-observations.json`](programs/deadline-escrow/fed-devnet-observations.json): it recomputes the time-weighted mark with the resolver's rules and re-hashes the canonical JSON, then compares the hash to the on-chain evidence hash. [`lib/deadline-evidence.ts`](lib/deadline-evidence.ts) mirrors `calculateTwap`/`hashObservations` and must stay in step with `scripts/lib/deadline.cjs`.

The list is indexed by the quote store, not by a chain-wide scan, so it covers fills this service issued. A fresh database cannot discover positions opened by another instance; that needs an indexer or `getProgramAccounts` indexing.

### Market price chart

[`components/markets/market-chart.tsx`](components/markets/market-chart.tsx) draws the PREDICT reference mark for one pool as the first block of every market page, above futures and spot. It plots only what was actually sampled: a silence longer than 90 seconds is a gap, the line is the reference mark (never labelled as an entry price), and there is no volume series because Closemark does not index PREDICT swaps.

- A PREDICT pool account holds only its current state, so there is no history to fetch. [`server/market-history.mjs`](server/market-history.mjs) records confirmed samples (`blockTime`, slot, YES price in base units) in `node:sqlite` and serves them at `GET /api/v1/markets/history?pool=<address>&limit=<n>[&since=<unix>]`. Sampling is throttled to one read per pool per 12 seconds; a failed read returns the samples already recorded plus a `warning`, never invented data.
- In `vite dev` the endpoint is mounted by [`vite.config.ts`](vite.config.ts) and a background sampler polls every catalog pool (`CLOSEMARK_MARKET_SAMPLER=0` turns that off). The standalone `npm run deadline:serve` serves the same route and samples on request. `CLOSEMARK_MARKET_DB` selects the store (`.data/market-history.sqlite`, gitignored).
- History starts when the sampler starts; there is no backfill and nothing is shared between browsers but the store. The chart is client-rendered SVG ([`hooks/use-market-history.ts`](hooks/use-market-history.ts) polls every 10 seconds), so it needs no charting dependency.
- Production has no endpoint yet: a serverless function cannot keep the sample store or the sampler running, so a deployed build shows "Price history is unavailable" until the frontend is pointed at a persistent host with `VITE_MARKET_HISTORY_URL`. `npm run test:market-history` covers throttling, overwrite-by-block-second, gaps, failed reads and input validation.

### Running a live series

[`backend/deadline/fed-series.devnet.live.json`](backend/deadline/fed-series.devnet.live.json) is the proposed live Fed terms: `status: "live"`, a Dec. 7, 2026 observation window, a 5¢ maker buffer, 10 contracts per quote and a 10 mUSDC reservation cap. The maker and resolver addresses in it are locally generated devnet wallets (`.keys/`, gitignored); the file is inert until those wallets are funded and the service is mounted.

1. `npm run deadline:devnet:check -- --terms backend/deadline/fed-series.devnet.live.json` runs the same read-only preflight as the draft and now accepts `status: "draft"` or `"live"`. It must report `checks-passed`: funding covers the cap plus rent and fee, the reference is fresh and liquid, and the pool closes after the window.
2. Fund the maker (`execution.maker`) with at least 10 mUSDC and about 0.01 devnet SOL. Traders need mUSDC only; the maker is the fee payer and pays position rent.
3. `npm run dev` mounts the live series by itself when `backend/deadline/fed-series.devnet.live.json` and `.keys/maker.json` both exist — the dev server logs which terms it mounted. Set `CLOSEMARK_DEADLINE_CONFIG`/`CLOSEMARK_MAKER_KEYPAIR` (shell or `.env.local`; the dev server reads `CLOSEMARK_*` from `.env` files) to point elsewhere, or `CLOSEMARK_DISABLE_LIVE_SERIES=1` to keep the draft view. `npm run deadline:serve` mounts the same handler standalone on `:8787`. With nothing configured the endpoint keeps the draft-only behaviour: a series document, `409` for quotes and `501` for positions.
4. For a browser hosted elsewhere, set `CLOSEMARK_ALLOWED_ORIGIN` on the service and point the app at it with `VITE_DEADLINE_API_URL`. The quote store is `node:sqlite` (`CLOSEMARK_QUOTE_STORE`), so the service needs a persistent process — a serverless function will not keep reservations.

The live path prices each side from the confirmed PREDICT mark plus `makerBufferBaseUnits` (long above the mark, short below), so no checked-in price goes stale. [`backend/deadline/devnet-chain.cjs`](backend/deadline/devnet-chain.cjs) only exposes `send` when a signer is supplied; the preflight and draft previews still read with the broadcast-free port. Restart-safe retries, quote binding and maker reservation accounting are covered by `npm run test:deadline:backend`.

**Demo goal:** One public Fed event, one deadline future and one sourced alert. Show a real PREDICT swap, a trader opening a long or short against available liquidity, and an on-chain payout before the event verdict. Include a public repo, a short demo and transaction links. Identify the hackathon work built on top of the existing frontend. The submission cutoff is **Dec. 8, 2026, 4:00 p.m. ET (21:00 UTC)**.
