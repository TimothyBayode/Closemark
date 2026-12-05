# Fed deadline future: devnet quote/fill API

For review with Timothy. The handler supports an offline fixture, a read-only devnet draft preview, and an explicitly enabled devnet pilot with optional public wallet access through a trusted proxy. No series is approved in the repo, and the API is not publicly deployed or wired to the frontend. PREDICT supplies the YES reference price; the Closemark escrow locks separate mUSDC from the trader and maker.

## Series terms to approve

The [draft config](fed-series.devnet.draft.json) pins the Fed pool, deployed escrow and devnet mUSDC mint. Proposed defaults: five-minute observation, 90-second refund grace, 30-second quotes, at most 10 contracts per quote and 10 mUSDC in total outstanding maker reservations. The pilot will not quote more than 10 contracts at a time. The maker takes the other side and pays transaction fees and rent.

- Set `cutoff < start < end < refundAfter` in Unix seconds (UTC), with `end - start = 300` and `refundAfter - end = 90` if the proposed durations are accepted. The Dec. 4 UI preview is not an executable schedule.
- Confirm funded maker and independent resolver public addresses, plus the maker pricing policy and funded limits. The resolver must not be the maker or trader. Agree on how the resolver will collect and attest to the observation window before piloting a payout. Keep keys and RPC secrets server-side and outside the repo.
- A draft or incomplete config cannot issue quotes. Before opening a series, verify the RPC's devnet genesis, the program and mint, and that the PREDICT pool is open and ends **after** `end`.

## HTTP interface

| Endpoint | Request → response |
| --- | --- |
| `GET /api/v1/deadline/series/:seriesId` | `200 Series`; availability is indicative and is zero unless quoting is open. A specific size is only guaranteed by a firm quote. |
| `POST /api/v1/deadline/auth/challenge` | Public mode: `{ trader }` → `201 WalletChallenge`. |
| `POST /api/v1/deadline/auth/session` | Public mode: `{ challengeId, signatureBase64 }` → `201 WalletSession`. |
| `POST /api/v1/deadline/quotes` | `{ seriesId, trader, side, quantity }` → `201 Quote`. `side` is the trader's side. |
| `POST /api/v1/deadline/quotes/:quoteId/fill` | `{ signedTransactionBase64 }` → `202 Fill` if pending, `200 Fill` if terminal. Retry with the same quote ID and signed payload. |
| `GET /api/v1/deadline/quotes/:quoteId/fill` | `200 Fill` for an accepted submission; `404` if none exists for that wallet. Poll this after a submission timeout. |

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
type ApiError = { code: string; message: string }
type Fill = {
  quoteId: string; positionAddress: Address; status: 'pending' | 'confirmed' | 'failed'
  transactionSignature: string | null; error: ApiError | null
}
```

Quantity counts whole contracts. Each contract escrows `1_000_000` base units: at entry YES price `p`, the long deposits `quantity × p` and the short deposits `quantity × (1_000_000 − p)`. Both sides use the same YES price for a given fill. At 60¢, 10 contracts lock `"6000000"` from the long and `"4000000"` from the short.

Request errors use `{ error: { code, message } }`: `400 INVALID_REQUEST`, `403 INVALID_TRADER_SIGNATURE`, `404 SERIES_NOT_FOUND` / `QUOTE_NOT_FOUND` / `FILL_NOT_FOUND`, `409 SERIES_NOT_OPEN` / `QUOTE_EXPIRED` / `QUOTE_MISMATCH` / `TRADER_UNFUNDED` / `MAKER_CAPACITY` / `SIZE_UNAVAILABLE`, `429 RATE_LIMITED`, and `503 RPC_UNAVAILABLE` / `REFERENCE_UNAVAILABLE`. A terminal chain failure is reported in `Fill.error` (e.g. `TRANSACTION_FAILED` or `BLOCKHASH_EXPIRED`); a timeout alone is not a terminal failure.

### Wallet authentication in public mode

1. Request a challenge for the connected `trader`. Sign the decoded `messageBase64` bytes with the wallet's `solana:signMessage` feature. This is a sign-in prompt bound to the app origin, wallet, devnet and a one-use nonce, not a transaction. The challenge expires in 90 seconds.
2. Post the `challengeId` and the raw 64-byte signature encoded in standard base64. Use the returned `Authorization: Bearer <token>` for quotes and both fill endpoints; the wallet in the quote must match the session. Keep the token in memory, clear it when switching wallets, and sign in again on `401 WALLET_AUTH_REQUIRED`. Sessions last 10 minutes and expire on a service restart; pending quotes and fills remain stored and accessible to the same wallet after signing in again.
3. Use `solana:signTransaction` for each quote as below. The sign-in is separate and reusable. Other wallets cannot submit or inspect your fill through this API, even if they know the quote ID. The series view is readable without a wallet session.

Additional errors: `403 INVALID_WALLET_PROOF` / `WALLET_MISMATCH` / `ORIGIN_NOT_ALLOWED`, `409 CHALLENGE_EXPIRED`. `401 UNAUTHORIZED` or `403 PROXY_REQUIRED` from the listener means the trusted proxy or local operator credentials are missing or misconfigured, not a wallet error.

## Signing and retry rules

1. **Quote.** Atomically reserve the maker's mUSDC against its funded balance and cap, accounting for outstanding quotes and in-flight fills. Budget fee/rent SOL separately. Allocate one stable position per quote. Build the transaction on the server: create the escrow position, create its vault ATA and call [`openInstruction`](../../scripts/lib/deadline.cjs) with the configured terms. The trader and maker must be distinct and have funded mUSDC ATAs. Keep a position-signed copy server-side with the blockhash validity, not the position key; return an unsigned copy to the wallet. Set `expiresAt` to at most `issuedAt + quoteTtlSeconds` and leave time before cutoff; an invalid blockhash expires the quote sooner. Allow one active reservation per trader.
2. **Sign and fill.** The wallet signs once with `signTransaction`, not `signAndSendTransaction`, and returns the legacy transaction serialized with missing signatures allowed. Compare the exact message bytes to the stored quote and verify the signature from its bound trader. Reject edits or unexpected instructions. For a new submission, recheck expiry, blockhash, cutoff and funding. Copy only the verified trader signature into the position-signed transaction, then add the maker signature. The resolver does not sign the open.
3. **Recover.** Serialize submissions and persist the signed transaction and signature before broadcasting. On retry, reconcile the signature and stable position; only rebroadcast the same bytes while still valid, funded, and before cutoff. Keep uncertain submissions pending and reserved until reconciled. `GET` polls without broadcasting. The pilot reports `confirmed` only after finality and after it observes the expected escrow position. A transaction already sent can still land past the quote's wall-clock expiry; the program enforces the series cutoff.
4. **Recover abandoned fills.** While entry is open, a series view or valid quote request checks a rotating batch of up to four pending fills, no more often than every five seconds per service instance. This works across restarts using the saved fills and never broadcasts. Failed reads or ambiguous results leave reservations intact. Before reusing released capacity, read funding at or after the last reconciled slot.

**Acceptance:** Open a long and a short from a funded wallet without coordinating a counterparty. Verify the exact on-chain position terms and both collateral transfers. Reject expired quotes, edited transactions and wrong-wallet signatures; competing quotes must not overcommit the maker, and duplicate submissions must return the same fill rather than open another position.

## Offline verification

```sh
npm ci
npm run test:deadline:backend
```

Use Node 24 or later. These tests use real Solana messages and signatures with throwaway keys, a local SQLite quote store, an authenticated loopback HTTP listener, and simulated RPC and collateral transfers. They cover both access modes, wallet proof and rate limits, and the acceptance command's two-sided verification and lost-response replay. They don't execute the SBF program, call a live RPC or submit anything on-chain.

On a host with the Solana build tools, [build the escrow and run `npm run test:deadline`](../../programs/deadline-escrow/README.md#build-and-test). The LiteSVM suite passes the backend's signed transaction bytes to the compiled escrow. It checks that a trader signs once for each side, that both token accounts fund the correct vault, and that a retry after a lost response and SQLite restart returns the original signature and position without another submission or deposit. The PREDICT account and quote prices are fixtures; the escrow and SPL Token transfers execute locally.

The execution store locks its SQLite file for one process and binds it to the approved terms, including across restarts. Use the same database and a dedicated maker. Do not run another service or open a second database against that wallet. Keep the DB in a private directory outside the repo.

## Read-only devnet preflight

```sh
npm run deadline:devnet:check
```

The check uses `CLOSEMARK_DEVNET_RPC_URL` or the public Solana devnet endpoint. It verifies the devnet genesis hash, the deployed programs and mUSDC mint, reads the pinned Fed pool's confirmed reference mark and close time, and lists blockers in `readiness.blockers`. It doesn't load a wallet, enable quotes, or broadcast. A draft series can show a fresh reference mark, but still reports zero available contracts.

To check proposed terms, copy [the draft config](fed-series.devnet.draft.json) to a local `candidate.json` and keep the series ID, cluster, programs, reference pool, collateral and `status: "draft"` unchanged. Fill in the schedule in UTC Unix seconds, `execution.maker` and `resolver` with distinct public wallet addresses, and `execution.pricingPolicy`. Never pass keypair files or RPC secrets as candidate terms.

```sh
npm run deadline:devnet:check -- --terms /path/to/candidate.json
```

The proposed `execution.pricingPolicy` schema is:

| Field | Candidate value |
| --- | --- |
| `kind` | `"predict-fee-aware"` |
| `makerBufferBaseUnits` | Decimal string from `"0"` to `"499999"`, in six-decimal mUSDC base units per contract |
| `maxReferenceAgeSeconds` | Positive integer number of seconds |

The [`predict-fee-aware` policy](pricing.cjs) uses the [PREDICT curve](https://predict-pm-amm.dev/helpers/pm-amm-helpers.ts) and a fresh sample's time-adjusted reserves. It estimates the fee-inclusive cost of buying the same number of YES tokens for a long, or NO tokens for a short. It rounds the per-contract cost up, uses at least the same-side reference mark, and adds the maker buffer. For a short, the API quotes the complement of that NO cost as the YES entry. A size that cannot be priced strictly between zero and one mUSDC is rejected. The futures fill does **not** place a PREDICT swap or hedge. The reference mark and executable entry are separate API fields.

The preflight requires more than one quote TTL before cutoff, an open and liquid sample within the selected age limit, a price for at least one contract on each side, and a pool close strictly after the observation ends. The maker's spendable mUSDC must cover the full reservation cap; its SOL must cover rent and the RPC fee estimate for one unsigned three-signer open. This is a snapshot, not a reservation or proof of wallet control.

| Exit code | Meaning |
| --- | --- |
| `0` | The default report ran successfully, or a candidate returned `checks-passed`. The series remains a draft and `quotesEnabled` stays `false`. |
| `2` | With `--terms`, the candidate returned `blocked`. Review `readiness.blockers` for missing or invalid terms, reference constraints, or low funding. |
| `1` | Invalid invocation or terms file, or a check could not be completed (for example, an RPC read or fee estimate failed). |

The [read-only adapter](devnet-chain.cjs) also reads funding, rent, fees, and fill status. It checks signature history again after finalized blockhash expiry and requires absence of an escrow account at that finalized slot before reporting expiry. A read error is not proof of failure. Funding reads honor the last reconciled slot before reservations can be reused.

## Run an approved local devnet pilot

Only after preflight passes and the schedule, funded maker, independent resolver and pricing terms are agreed, save a separate local copy of the checked candidate with `status: "approved"`. The checked-in draft stays unchanged. Use a devnet-only maker keypair (mode `600`) and a database directory (mode `700`) outside the repo. Set `CLOSEMARK_DEADLINE_PILOT_TOKEN` to a private, random URL-safe value of 32–128 characters.

```sh
npm run deadline:devnet:pilot -- --enable-fills \
  --terms /path/to/approved.json \
  --maker-keypair /private/devnet-maker.json \
  --db /private/deadline/quotes.sqlite
```

The listener binds to `127.0.0.1:8787` by default. Without `--public-origin`, send `Authorization: Bearer <pilot token>` from a trusted local client only. Never put the token in browser code, a `VITE_` variable or logs. The pilot checks the devnet identity at startup and checks the live reference, balances, cutoff and blockhash before signing; it does not submit on startup.

### Enable public wallet access

Add `--public-origin https://your-app.example` to the pilot command. Serve `/api/v1/deadline/` from that same HTTPS app origin with a trusted reverse proxy on the host. Keep the Node listener bound to loopback. The proxy must overwrite `X-Closemark-Proxy-Token` with its copy of the private pilot token and overwrite `X-Closemark-Client-IP` with a single verified client IP, not a value supplied by the browser. Forward the wallet's `Authorization` and `Origin` headers. Do not cache responses or log authorization headers. If there is a CDN in front, configure trusted client-IP handling at the proxy before opening the route.

For example, inside the app's TLS server block in nginx:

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

Public mode limits each IP to 90 requests/minute, including at most 12 sign-in requests and 8 quote attempts, and each signed-in wallet to 4 quote attempts/minute across IPs. The maker still allows only one active reservation per trader. Use edge rate limiting as well, and never proxy the trusted-local mode to public users.

### Funded devnet acceptance

Leave enough time before cutoff for two finalized fills. Fund a distinct trader's devnet mUSDC ATA with at least 2 mUSDC. The maker needs mUSDC for its side and SOL for two opens. Keep the trader and maker keypair files private and outside the repo; the acceptance command only loads the trader key. Ensure the independent resolver or refund plan is in place.

```sh
npm run deadline:devnet:accept -- --submit \
  --api https://your-app.example \
  --terms /path/to/approved.json \
  --trader-keypair /private/devnet-trader.json
```

For the trusted local pilot, use `--local-pilot --api http://127.0.0.1:8787` with the private pilot token in the environment. The command checks the devnet identity and exact escrow message before signing. It opens one contract per side, checks the finalized positions, maker fee payer, two mUSDC debits and vault credit for each fill, and confirms that replay returns the same signature and position. A passing run prints JSON with both Explorer links. If a response is lost, it retries the same signed payload, never a new quote. If it exits after attempting a fill, inspect the printed quote/position before rerunning. It does not settle or refund.

Public launch is not complete until an approved series passes funded devnet acceptance through the public route and Timothy connects the browser flow. Local pilot and offline results are integration evidence, not user activity.
