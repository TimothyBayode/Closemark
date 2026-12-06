# Fed deadline future: devnet quote/fill API

The handler supports an offline fixture, a read-only devnet draft preview, and an explicitly enabled tester pilot with wallet access through a trusted proxy. No pilot terms are approved in the repo. Timothy's existing [devnet frontend mount](#existing-devnet-frontend-mount) is separate from the pilot. PREDICT supplies the YES reference price; the Closemark escrow locks separate mUSDC from the trader and maker. See the [integration and acceptance guide](integration-guide.md) for staging, browser wiring and the independent resolver runbook.

## Series terms to approve

The [draft config](fed-series.devnet.draft.json) pins the Fed pool, deployed escrow and devnet mUSDC mint. Proposed defaults: five-minute observation, 90-second refund grace, 30-second quotes, at most 10 contracts per quote and 10 mUSDC in total outstanding maker reservations. The pilot will not quote more than 10 contracts at a time. The maker takes the other side and pays transaction fees and rent.

- Set `cutoff < start < end < refundAfter` in Unix seconds (UTC). Fed v1 requires a 300-second window, 90-second grace, 15-second sampling, at least two contributing observations, at most 40 seconds of coverage gap and a minimum reserve of at least five tokens (five million base units). The Dec. 4 UI preview is not an executable schedule.
- Confirm funded maker and independent resolver public addresses, plus the maker pricing policy and funded limits. The resolver must not be the maker or trader. Agree on how the resolver will collect and attest to the observation window before piloting a payout. Keep keys and RPC secrets server-side and outside the repo.
- A draft or incomplete config cannot issue quotes. Before opening a series, verify the RPC's devnet genesis, the program and mint, and that the PREDICT pool is open and ends **after** `end`.

## HTTP interface

| Endpoint | Request → response |
| --- | --- |
| `GET /api/v1/deadline/series/:seriesId` | `200 Series`; availability is indicative and is zero unless quoting is open. Request a firm quote for a specific size. |
| `POST /api/v1/deadline/auth/challenge` | Wallet mode: `{ trader }` → `201 WalletChallenge`. |
| `POST /api/v1/deadline/auth/session` | Wallet mode: `{ challengeId, signatureBase64 }` → `201 WalletSession`. |
| `POST /api/v1/deadline/quotes` | `{ seriesId, trader, side, quantity }` → `201 Quote`. `side` is the trader's side. |
| `POST /api/v1/deadline/quotes/:quoteId/fill` | `{ signedTransactionBase64 }` → `202 Fill` if pending, `200 Fill` if terminal. Retry with the same quote ID and signed payload. |
| `GET /api/v1/deadline/quotes/:quoteId/fill` | `200 Fill` for an accepted submission; `404` if none exists for that wallet. Poll this after a submission timeout. |
| `POST /api/v1/deadline/close-quotes` | `{ seriesId, trader, positionAddress }` → `201 CloseQuote` for the full open position. |
| `POST /api/v1/deadline/close-quotes/:quoteId/fill` | `{ signedTransactionBase64 }` → `202 Fill` if pending, `200 Fill` if terminal. Retry with the same quote ID and signed payload. |
| `GET /api/v1/deadline/close-quotes/:quoteId/fill` | `200 Fill` for an accepted close submission; `404` if none exists for that wallet and quote. |
| `GET /api/v1/deadline/positions/:positionAddress` | `200 Position` as of a finalized bank; supply the position address from the fill. Applies after entry closes. |
| `GET /api/v1/deadline/positions?trader=<address>&seriesId=<id>` | `200 { positions, observedAt }` — every position that wallet holds, indexed from the quote store and verified against the escrow program. See [`positions-read-api.md`](positions-read-api.md). |
| `GET /api/v1/deadline/positions/:positionAddress/evidence` | `200 SettlementEvidence`; exact JSON bytes hashed on-chain, only if the evidence has been published and verifies against the settled position. |
| `POST /api/v1/deadline/positions/:positionAddress/claim-transaction` | `{ wallet }` → `200 PayoutTransaction` for an unclaimed participant on a finalized position. Prepares only; wallet signs and sends. |
| `POST /api/v1/deadline/positions/:positionAddress/refund-transaction` | `{ wallet }` → `200 PayoutTransaction` for an open position once refund is eligible. Prepares only; any fee-paying wallet can sign and send on-chain. |

```ts
type Address = string // base58 Solana public key
type UInt = string // unsigned decimal integer, parsed as BigInt
type UnixSeconds = number
type Side = 'long' | 'short'
type Schedule = { cutoff: UnixSeconds; start: UnixSeconds; end: UnixSeconds; refundAfter: UnixSeconds }
type WalletChallenge = { challengeId: string; trader: Address; messageBase64: string; expiresAt: UnixSeconds }
type WalletSession = { trader: Address; token: string; expiresAt: UnixSeconds }

type Series = {
  seriesId: string; cluster: 'devnet'; state: 'draft' | 'open' | 'closed' | 'unavailable'
  escrowProgram: Address; referencePool: Address; collateralMint: Address; collateralDecimals: 6
  schedule: Schedule | null; resolver: Address | null; maker: Address | null; feePayer: Address | null
  referenceYesPriceBaseUnits: UInt | null; referenceObservedAt: UnixSeconds | null
  availableContracts: Record<Side, UInt>
}
type Quote = {
  quoteId: string; seriesId: string; trader: Address; side: Side; quantity: UInt
  referenceYesPriceBaseUnits: UInt; entryYesPriceBaseUnits: UInt
  traderCollateralBaseUnits: UInt; makerCollateralBaseUnits: UInt
  expiresAt: UnixSeconds; lastValidBlockHeight: number; positionAddress: Address
  transactionBase64: string // unsigned legacy Solana transaction, not just the message
}
type CloseQuote = {
  quoteId: string; seriesId: string; trader: Address; positionAddress: Address; side: Side; quantity: UInt
  closeYesPriceBaseUnits: UInt; payoutBaseUnits: UInt; expiresAt: UnixSeconds
  lastValidBlockHeight: number; transactionBase64: string
}
type ApiError = { code: string; message: string }
type Fill = {
  quoteId: string; positionAddress: Address; status: 'pending' | 'confirmed' | 'failed'
  transactionSignature: string | null; error: ApiError | null
}
type Position = {
  seriesId: string; cluster: 'devnet'; positionAddress: Address; positionUrl: string; vaultAddress: Address
  status: 'open' | 'settled' | 'refunded' | 'closed'; slot: number; chainTime: UnixSeconds
  long: Address; short: Address; resolver: Address; referencePool: Address; collateralMint: Address
  schedule: Schedule; quantity: UInt; entryYesPriceBaseUnits: UInt
  settlementYesPriceBaseUnits: UInt | null; closeYesPriceBaseUnits: UInt | null
  observationsHash: string | null; evidencePath: string | null
  refundEligible: boolean
  collateralBaseUnits: Record<Side, UInt>
  claims: Record<Side, { claimed: boolean; payoutBaseUnits: UInt | null }>
}
type SettlementEvidence = {
  schema: 'closemark-fed-observations-v1'; cluster: 'devnet'; seriesId: string; referencePool: Address
  start: UnixSeconds; end: UnixSeconds; sampleIntervalSeconds: 15; minObservations: 2
  maxCoverageGapSeconds: 40; minReserveBaseUnits: UInt
  samples: { slot: number; time: UnixSeconds; minReserve: number; yesMicros: number | null }[]
}
type PayoutTransaction = {
  kind: 'claim' | 'refund'; positionAddress: Address; feePayer: Address; lastValidBlockHeight: number
  claimBaseUnits: UInt | null; transactionBase64: string // unsigned legacy transaction, sole signer is feePayer
}
```

Quantity counts whole contracts. Each contract escrows `1_000_000` base units: at entry YES price `p`, the long deposits `quantity × p` and the short deposits `quantity × (1_000_000 − p)`. Both sides use the same YES price for a given fill. At 60¢, 10 contracts lock `"6000000"` from the long and `"4000000"` from the short.

JSON request bodies must be objects, at most 4096 bytes. Error responses use `{ error: { code, message } }`. Branch on the code, not the message.

| HTTP | Codes |
| --- | --- |
| `400` | `INVALID_REQUEST` — invalid payload, quantity, address or transaction encoding. |
| `401` | `WALLET_AUTH_REQUIRED` — sign in again; `UNAUTHORIZED` — proxy or trusted-local credentials missing/incorrect. |
| `403` | `WALLET_NOT_ALLOWED`, `INVALID_WALLET_PROOF`, `WALLET_MISMATCH`, `INVALID_TRADER_SIGNATURE`, `POSITION_WALLET_MISMATCH`, `ORIGIN_NOT_ALLOWED`, `PROXY_REQUIRED`. |
| `404` | `NOT_FOUND`, `SERIES_NOT_FOUND`, `QUOTE_NOT_FOUND`, `FILL_NOT_FOUND`, `POSITION_NOT_FOUND`, `EVIDENCE_NOT_FOUND`. A different wallet's quote/fill also returns `404`. |
| `409` | `CHALLENGE_EXPIRED`, `SERIES_NOT_OPEN`, `QUOTE_EXPIRED`, `QUOTE_MISMATCH`, `TRADER_UNFUNDED`, `MAKER_CAPACITY`, `SIZE_UNAVAILABLE`, `POSITION_NOT_FINALIZED`, `ALREADY_CLAIMED`, `REFUND_NOT_ELIGIBLE`. |
| `409` (close) | `POSITION_NOT_OPEN`, `CLOSE_NOT_OPEN`, `CLOSE_PENDING`, `CLOSE_UNAVAILABLE` (escrow upgrade needed), `CLOSE_REJECTED` (preflight failed), `CLOSE_FEE_TOO_HIGH`. |
| `429` | `RATE_LIMITED` — slow down, or an existing quote/fill is still active for this trader. |
| `500` | `INTERNAL_ERROR` — unexpected service error; no private exception details in the response. |
| `503` | `RPC_UNAVAILABLE`, `REFERENCE_UNAVAILABLE`, `EVIDENCE_UNAVAILABLE` — retry reads later; do not infer a terminal failure. |

A terminal open failure is reported in `Fill.error` with status `failed` (e.g. `TRANSACTION_FAILED` or `BLOCKHASH_EXPIRED`). A timeout alone is not a terminal failure.

### Wallet authentication through the proxy

1. Request a challenge for the connected `trader`. Sign the decoded `messageBase64` bytes with the wallet's `solana:signMessage` feature. This is a sign-in prompt bound to the app origin, wallet, devnet and a one-use nonce, not a transaction. The challenge expires in 90 seconds. See [`challengeMessage`](admission.cjs#L23) for the exact UTF-8 text.
2. Post the `challengeId` and the raw 64-byte signature encoded in standard base64. Use the returned `Authorization: Bearer <token>` for open and close quotes and fills, and both payout-transaction endpoints. The request's `trader` or `wallet` must match the session. Keep the token in memory, clear it when switching wallets, and sign in again on `401 WALLET_AUTH_REQUIRED`. Sessions last 10 minutes and expire on a service restart; pending quotes and fills remain stored and accessible to the same wallet after signing in again.
3. Use `solana:signTransaction` for each quote as below. The sign-in is separate and reusable. Other wallets cannot submit or inspect your fill through this API, even if they know the quote ID. Read-only series, position and evidence views need the trusted proxy but not a wallet session; apply the staging access gate to all routes. An unauthorized tester wallet receives `403 WALLET_NOT_ALLOWED` at sign-in.

`401 UNAUTHORIZED` or `403 PROXY_REQUIRED` from the listener means the trusted proxy or local operator credentials are missing or misconfigured, not a wallet error.

## Signing and retry rules

1. **Quote.** Atomically reserve the maker's mUSDC against its funded balance and cap, accounting for outstanding quotes and in-flight fills. Budget fee/rent SOL separately. Allocate one stable position per quote. Build the transaction on the server: create the escrow position, create its vault ATA and call [`openInstruction`](../../scripts/lib/deadline.cjs) with the configured terms. The trader and maker must be distinct and have funded mUSDC ATAs. Keep a position-signed copy server-side with the blockhash validity, not the position key; return an unsigned copy to the wallet. Set `expiresAt` to at most `issuedAt + quoteTtlSeconds` and leave time before cutoff; an invalid blockhash expires the quote sooner. Allow one active reservation per trader.
2. **Sign and fill.** The wallet signs once with `signTransaction`, not `signAndSendTransaction`, and returns the legacy transaction serialized with missing signatures allowed. Compare the message to the stored quote and verify the signature from its bound trader. Mobile wallets commonly append a `ComputeBudget` instruction while signing; that is the only accepted difference, because it cannot change accounts, amounts or programs. A transaction that differs in any other way is rejected. With an unchanged message, copy the verified trader signature into the position-signed transaction, then add the maker signature. With an added compute-budget instruction, re-sign the position slot (the service keeps that per-quote keypair in the store; it only authorises creating the position account) and verify both signatures over the trader's message before the maker co-signs. The resolver does not sign the open.
3. **Recover.** Serialize submissions and persist the signed transaction and signature before broadcasting. On retry, reconcile the signature and stable position; only rebroadcast the same bytes while still valid, funded, and before cutoff. Keep uncertain submissions pending and reserved until reconciled. `GET` polls without broadcasting. The pilot reports `confirmed` only after finality and after it observes the expected escrow position. A transaction already sent can still land past the quote's wall-clock expiry; the program enforces the series cutoff.
4. **Recover abandoned fills.** While entry is open, a series view or valid quote request checks a rotating batch of up to four pending fills, no more often than every five seconds per service instance. This works across restarts using the saved fills and never broadcasts. Failed reads or ambiguous results leave reservations intact. Before reusing released capacity, read funding at or after the last reconciled slot.

**Acceptance:** Open a long and a short from a funded wallet without coordinating a counterparty. Verify the exact on-chain position terms and both collateral transfers. Reject expired quotes, edited transactions and wrong-wallet signatures; competing quotes must not overcommit the maker, and duplicate submissions must return the same fill rather than open another position.

### Early close

- The trader can request a firm quote for the **whole** open position until the observation window ends, including after the entry cutoff. A long closes at the maker's bid; a short closes at the maker's ask. The service uses the opposite side of its existing entry pricing policy and a fresh PREDICT sample. `closeYesPriceBaseUnits` is the executable YES price. `payoutBaseUnits` is the trader's resulting wallet credit; subtract their entry collateral to get their realised P&L.
- The exact unsigned transaction must simulate successfully before the service returns it. The existing v1 devnet deployment returns `CLOSE_UNAVAILABLE`; the escrow needs the [early-close upgrade](../../programs/deadline-escrow/README.md#early-close-upgrade) at the same program address to close its existing positions. If the transaction is eligible, the wallet signs once. The maker verifies the signed quote and SOL budget, then co-signs and pays fees and any destination-account rent. Wallet-added compute-budget instructions may add at most 50,000 lamports above the quoted base fee.
- The close instruction records the agreed price and enforces the quoted expiry and the observation-window end on chain. The same transaction pays both wallets from the escrow via `claim`, with no new deposits. The resolver cannot settle a closed position. The service persists the signed bytes before sending, permits only one outstanding submission per position, and reports `confirmed` only when its signature is finalized and the position records the quoted price and both payouts. Poll after a timeout; repost only the same quote ID and signed bytes while the quote is valid.

### Position and payout rules

- `Position` is read from the escrow account and Clock in the same **finalized** bank. `chainTime` determines `refundEligible`; do not infer eligibility from the browser clock. Only positions with the configured program, maker, resolver, reference, and schedule are returned. A new fill may be missing until finalized. The URL is an account/position link, not a transaction receipt.
- `settled` uses the resolver's YES mark; `closed` uses the signed close price; `refunded` uses the entry YES price. Each position pays `quantity × price` to Long and `quantity × (1_000_000 − price)` to Short. Open positions have null payouts. `claimed` means that wallet's claim already executed; `payoutBaseUnits` still shows its original entitlement.
- `refund-transaction` contains only escrow `refund` and changes state without paying tokens. `claim-transaction` contains idempotent creation of the wallet's devnet mUSDC associated token account (if absent) and escrow `claim` to that account. The wallet pays SOL fees and any destination-account rent. The API never signs, submits or records these wallet actions; the wallet submits directly to **devnet**, then checks the finalized receipt and refreshes `Position`. Retain the action signature until finalized or its blockhash is definitively expired before preparing a replacement. The program prevents repeat payment.
- Settlement is an operator-only action, **not an HTTP write endpoint**. `evidencePath` is set on settled positions even if the artifact has not yet been published. Verify a downloaded artifact by hashing its exact UTF-8 bytes with SHA-256; do not reformat JSON. Compare the hash and recomputed mark with the position's fields. `EVIDENCE_NOT_FOUND` means no artifact available; `EVIDENCE_UNAVAILABLE` means the artifact could not be read/verified. Neither condition undoes a finalized settlement.

## Offline verification

```sh
npm ci
npm run test:deadline:backend
```

Use Node 24 or later. These tests use real Solana messages and signatures with throwaway keys, local SQLite stores, an authenticated loopback HTTP listener, and simulated RPC and collateral transfers. They cover both access modes, the tester allowlist, wallet proof and rate limits, one- and two-sided acceptance, lost-response replay, resolver restart and evidence, and settlement/refund/claim receipt checks. They don't execute the SBF program, call a live RPC or submit anything on-chain.

On a host with the Solana build tools, [build the escrow and run `npm run test:deadline`](../../programs/deadline-escrow/README.md#build-and-test). The LiteSVM suite passes the backend's signed transaction bytes to the compiled escrow. It checks both long and short openings and early closes, including exact payouts and zero ending vault balances, and retries after lost responses and SQLite restarts. It also runs independent settlement, a permissionless refund, and wallet-built claims. The PREDICT account and quote prices are fixtures; the escrow and SPL Token transfers execute locally.

The execution store locks its SQLite file for one process and binds it to the approved terms, including across restarts. Use the same database and a dedicated maker. Do not run another service or open a second database against that wallet. Keep the DB in a private directory outside the repo.

## Read-only devnet preflight

```sh
npm run deadline:devnet:check
```

The check uses `CLOSEMARK_DEVNET_RPC_URL` or the public Solana devnet endpoint. It verifies the devnet genesis hash, the deployed programs and mUSDC mint, reads the pinned Fed pool's confirmed reference mark and close time, and lists blockers in `readiness.blockers`. It doesn't load a wallet, enable quotes, or broadcast. A draft series can show a fresh reference mark, but still reports zero available contracts.

To check proposed pilot terms, copy [the draft config](fed-series.devnet.draft.json) to a local `candidate.json` and keep the series ID, cluster, programs, reference pool, collateral and `status: "draft"` unchanged. Fill in the schedule in UTC Unix seconds, `execution.maker` and `resolver` with distinct public wallet addresses, and `execution.pricingPolicy`. Never pass keypair files or RPC secrets as candidate terms. The checker also accepts the existing `status: "live"` terms for inspection, but it is read-only for both statuses.

```sh
npm run deadline:devnet:check -- --terms /path/to/candidate.json
```

The proposed `execution.pricingPolicy` schema is:

| Field | Candidate value |
| --- | --- |
| `kind` | `"predict-fee-aware"` |
| `makerBufferBaseUnits` | Decimal string from `"0"` to `"499999"`, in six-decimal mUSDC base units per contract |
| `maxReferenceAgeSeconds` | Positive integer number of seconds |

The pilot's [`predict-fee-aware` policy](pricing.cjs) uses the [PREDICT curve](https://predict-pm-amm.dev/helpers/pm-amm-helpers.ts) and a fresh sample's time-adjusted reserves. It estimates the fee-inclusive cost of buying the same number of YES tokens for a long, or NO tokens for a short. It rounds the per-contract cost up, uses at least the same-side reference mark, and adds the maker buffer. For a short, the API quotes the complement of that NO cost as the YES entry. A size that cannot be priced strictly between zero and one mUSDC is rejected. The futures fill does **not** place a PREDICT swap or hedge. The reference mark and executable entry are separate API fields.

The preflight requires more than one quote TTL before cutoff, an open and liquid sample within the selected age limit, a price for at least one contract on each side, and a pool close strictly after the observation ends. The maker's spendable mUSDC must cover the full reservation cap; its SOL must cover rent and the RPC fee estimate for one unsigned three-signer open. This is a snapshot, not a reservation or proof of wallet control.

| Exit code | Meaning |
| --- | --- |
| `0` | The default report ran successfully, or a candidate returned `checks-passed`. `quotesEnabled` stays `false`; preflight doesn't open either listener. |
| `2` | With `--terms`, the candidate returned `blocked`. Review `readiness.blockers` for missing or invalid terms, reference constraints, or low funding. |
| `1` | Invalid invocation or terms file, or a check could not be completed (for example, an RPC read or fee estimate failed). |

The [read-only adapter](devnet-chain.cjs) also reads funding, rent, fees, and fill status. It checks signature history again after finalized blockhash expiry. For an opening fill, the service also requires absence of an escrow account at that finalized slot before reporting expiry. A read error is not proof of failure. Funding reads honor the last reconciled slot before reservations can be reused.

## Existing devnet frontend mount

The [existing live terms](fed-series.devnet.live.json) and [server mount](../../server/deadline-service.mjs) remain available for Timothy's configured devnet setup. That path keeps its mark-plus/minus-buffer pricing and optional CORS, requires its own `status: "live"` config and matching maker key, and rejects `status: "approved"`. It is not the wallet-authenticated pilot or an approval to expose public quotes. See [the existing mount notes](../../AGENTS.md#running-a-live-series) and the [position list and claim API](positions-read-api.md).

## Run an approved local devnet pilot

Only with explicit execution approval, after a fresh preflight and agreement on the schedule, funded maker, independent resolver and pricing terms, save a separate local copy of the checked candidate with `status: "approved"`. Leave the checked-in terms and the local draft candidate unchanged. Use a devnet-only maker keypair (mode `600`) and a database directory (mode `700`) outside the repo. Set `CLOSEMARK_DEADLINE_PILOT_TOKEN` to a private, random URL-safe value of 32–128 characters.

```sh
npm run deadline:devnet:pilot -- --enable-fills \
  --terms /path/to/approved.json \
  --maker-keypair /private/devnet-maker.json \
  --db /private/deadline/quotes.sqlite
```

The listener binds to `127.0.0.1:8787` by default. Without `--public-origin`, send `Authorization: Bearer <pilot token>` from a trusted local client only. Never put the token in browser code, a `VITE_` variable or logs. The pilot checks the devnet identity at startup and checks the live reference, balances, cutoff and blockhash before signing; it does not submit on startup.

### Allow designated browser testers

For a separately approved tester pilot, add `--public-origin "$STAGING_ORIGIN" --allow-wallet "$TEST_TRADER"` to the pilot command. Use the actual authorized HTTPS app origin, with no path. `--allow-wallet` is repeatable. Serve `/api/v1/deadline/` from that same origin with a trusted reverse proxy on the host and a tester-only access gate. Keep the Node listener bound to loopback. The proxy must overwrite `X-Closemark-Proxy-Token` with its copy of the private pilot token and overwrite `X-Closemark-Client-IP` with a single verified client IP, not a value supplied by the browser. Forward the wallet's `Authorization` and `Origin` headers. Do not cache responses or log authorization headers. If there is a CDN in front, configure trusted client-IP handling at the proxy before opening the route. Unrestricted wallets require `--allow-public-wallets` instead of `--allow-wallet`; do not use that option for this pilot.

Example inside an **already tester-gated** TLS server block in nginx (not an access gate by itself):

```nginx
location ^~ /api/v1/deadline/ {
    client_max_body_size 4k;
    proxy_request_buffering on;
    proxy_cache off;
    proxy_set_header X-Closemark-Client-IP $remote_addr;
    proxy_set_header Authorization $http_authorization;
    proxy_set_header Origin $http_origin;
    # Private include sets proxy_set_header X-Closemark-Proxy-Token to the secret.
    include /run/secrets/closemark-deadline-proxy.conf;
    proxy_pass http://127.0.0.1:8787;
}
```

Wallet mode limits each IP to 90 requests/minute, including at most 12 sign-in requests and 8 quote attempts, and each signed-in wallet to 4 quote attempts/minute across IPs. The maker still allows only one active reservation per trader. Use edge rate limiting as well, and never proxy the trusted-local mode to public users.

### Funded devnet acceptance

Leave enough time before cutoff for two finalized fills. Fund a distinct trader's devnet mUSDC ATA with at least 2 mUSDC. The maker needs mUSDC for its side and SOL for two opens. Keep the trader and maker keypair files private and outside the repo; the acceptance command only loads the trader key. Ensure the independent resolver or refund plan is in place.

```sh
npm run deadline:devnet:accept -- --submit --side both \
  --api "$STAGING_ORIGIN" \
  --terms /path/to/approved.json \
  --trader-keypair /private/devnet-trader.json
```

For the trusted local pilot, use `--local-pilot --api http://127.0.0.1:8787` with the private pilot token in the operator environment; this does not exercise wallet admission. Use `--side long` or `--side short` for a one-side approval. `both` (the default) runs Long then Short. The command checks the devnet identity and exact escrow message before signing. It opens one contract per selected side, checks the finalized positions, maker fee payer, two mUSDC debits and vault credit for each fill, and confirms that replay returns the same signature and position. A passing run prints JSON with the Explorer links. If a response is lost, it retries the same signed payload, never a new quote. If it exits after attempting a fill, inspect the printed quote/position before rerunning. It does not settle, refund or claim; see the [resolver runbook](integration-guide.md#independent-resolver-and-payouts).

Gated pilot acceptance requires both funded devnet receipts and a working tester-gated browser flow. It does not authorize public launch. Local pilot and offline results are integration evidence, not user activity.
