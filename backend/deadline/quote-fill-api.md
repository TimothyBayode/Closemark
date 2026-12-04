# Fed deadline future: devnet quote/fill API draft

For review with Timothy. The request handler supports an offline fill fixture, a read-only devnet preview, and a live devnet series when the terms are `status: "live"` and a funded maker key is mounted. PREDICT supplies the YES reference price; the Closemark escrow locks separate mUSDC from the trader and maker.

## Series terms to approve

The [draft config](fed-series.devnet.draft.json) pins the Fed pool, deployed escrow and devnet mUSDC mint. Proposed defaults: five-minute observation, 90-second refund grace, 30-second quotes, at most 10 contracts per quote and 10 mUSDC in total outstanding maker reservations. The maker takes the other side and pays transaction fees and rent.

- Set `cutoff < start < end < refundAfter` in Unix seconds (UTC), with `end - start = 300` and `refundAfter - end = 90` if the proposed durations are accepted. [The live Fed terms](fed-series.devnet.live.json) proposes a Dec. 7, 2026 window; the draft keeps no schedule and the page never treats either as executable until the preflight passes and the service is mounted.
- Confirm funded maker and independent resolver public addresses, plus the maker pricing policy and funded limits. The resolver must not be the maker or trader. Keep keys and RPC secrets server-side and outside the repo.
- A draft or incomplete config cannot issue quotes. A live series quotes only after the preflight passes and a funded maker key is mounted; it prices each side from the confirmed reference mark plus `makerBufferBaseUnits`, so no checked-in price goes stale. Before opening a series, verify the RPC's devnet genesis, the program and mint, and that the PREDICT pool is open and ends **after** `end`; do not present the reference mark as an executable price.

## HTTP interface

| Endpoint | Request → response |
| --- | --- |
| `GET /api/v1/deadline/series/:seriesId` | `200 Series`; availability is indicative and is zero unless quoting is open. |
| `POST /api/v1/deadline/quotes` | `{ seriesId, trader, side, quantity }` → `201 Quote`. `side` is the trader's side. |
| `POST /api/v1/deadline/quotes/:quoteId/fill` | `{ signedTransactionBase64 }` → `202 Fill` if pending, `200 Fill` if terminal. Retry with the same quote ID and signed payload. |
| `GET /api/v1/deadline/quotes/:quoteId/fill` | `200 Fill` for an accepted submission; `404` if none exists. Poll this after a submission timeout. |

```ts
type Address = string // base58 Solana public key
type UInt = string // unsigned decimal integer, parsed as BigInt
type UnixSeconds = number
type Side = 'long' | 'short'
type Schedule = { cutoff: UnixSeconds; start: UnixSeconds; end: UnixSeconds; refundAfter: UnixSeconds }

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

Request errors use `{ error: { code, message } }`: `400 INVALID_REQUEST`, `403 INVALID_TRADER_SIGNATURE`, `404 SERIES_NOT_FOUND` / `QUOTE_NOT_FOUND` / `FILL_NOT_FOUND`, `409 SERIES_NOT_OPEN` / `QUOTE_EXPIRED` / `QUOTE_MISMATCH` / `TRADER_UNFUNDED` / `MAKER_CAPACITY`, `429 RATE_LIMITED`, and `503 RPC_UNAVAILABLE` / `REFERENCE_UNAVAILABLE`. A terminal chain failure is reported in `Fill.error` (e.g. `TRANSACTION_FAILED` or `BLOCKHASH_EXPIRED`); a timeout alone is not a terminal failure.

## Signing and retry rules

1. **Quote.** Atomically reserve the maker's mUSDC against its funded balance and cap, accounting for outstanding quotes and in-flight fills. Budget fee/rent SOL separately. Allocate one stable position per quote. Build the transaction on the server: create the escrow position, create its vault ATA and call [`openInstruction`](../../scripts/lib/deadline.cjs) with the configured terms. The trader and maker must be distinct and have funded mUSDC ATAs. Keep a position-signed copy server-side with the blockhash validity, not the position key; return an unsigned copy to the wallet. Set `expiresAt` to at most `issuedAt + quoteTtlSeconds` and leave time before cutoff; an invalid blockhash expires the quote sooner. Allow one active reservation per trader.
2. **Sign and fill.** The wallet signs once with `signTransaction`, not `signAndSendTransaction`, and returns the legacy transaction serialized with missing signatures allowed. Compare the exact message bytes to the stored quote and verify the signature from its bound trader. Reject edits or unexpected instructions. For a new submission, recheck expiry, blockhash, cutoff and funding. Copy only the verified trader signature into the position-signed transaction, then add the maker signature. The resolver does not sign the open.
3. **Recover.** Serialize submissions and persist the signed transaction and signature before broadcasting. On retry, reconcile the signature and stable position; only rebroadcast the same bytes while still valid. Keep uncertain submissions pending and reserved until reconciled. `GET` polls without broadcasting. Report `confirmed` only when the transaction succeeded and the expected escrow position was observed.
4. **Recover abandoned fills.** While the fixture is open, a series view or valid quote request checks a rotating batch of up to four pending fills, no more often than every five seconds per service instance. This works across restarts using the saved fills and never broadcasts. Failed reads or ambiguous results leave reservations intact. Before reusing released capacity, read funding at or after the last reconciled slot.

**Acceptance:** Open a long and a short from a funded wallet without coordinating a counterparty. Verify the exact on-chain position terms and both collateral transfers. Reject expired quotes, edited transactions and wrong-wallet signatures; competing quotes must not overcommit the maker, and duplicate submissions must return the same fill rather than open another position.

## Offline verification

```sh
npm ci
npm run test:deadline:backend
```

Use Node 24 or later. These tests use real Solana messages and signatures with throwaway keys, a local SQLite quote store, and simulated chain reads and collateral transfers. They don't execute the SBF program, call an RPC or submit anything on-chain.

On a host with the Solana build tools, [build the escrow and run `npm run test:deadline`](../../programs/deadline-escrow/README.md#build-and-test). The LiteSVM suite passes the backend's signed transaction bytes to the compiled escrow. It checks that a trader signs once for each side, that both token accounts fund the correct vault, and that a retry after a lost response and SQLite restart returns the original signature and position without another submission or deposit. The PREDICT account and quote prices are fixtures; the escrow and SPL Token transfers execute locally.

The local store supports one service instance for the series, with a dedicated maker, including across restarts. Keep persistent quote DBs in a private directory outside the repo.

## Read-only devnet preflight

```sh
npm run deadline:devnet:check
```

The check uses `CLOSEMARK_DEVNET_RPC_URL` or the public Solana devnet endpoint. It verifies the devnet genesis hash, the deployed programs and mUSDC mint, reads the pinned Fed pool's confirmed reference mark and close time, and lists blockers in `readiness.blockers`. It doesn't load a wallet, enable quotes, or broadcast. A draft series can show a fresh reference mark, but still reports zero available contracts.

To check proposed terms, copy [the draft config](fed-series.devnet.draft.json) to a local `candidate.json` and keep the series ID, cluster, programs, reference pool, collateral and a `status` of `"draft"` or `"live"` unchanged. Fill in the schedule in UTC Unix seconds, `execution.maker` and `resolver` with distinct public wallet addresses, and `execution.pricingPolicy`. Never pass keypair files or RPC secrets as candidate terms. [The live Fed terms](fed-series.devnet.live.json) is a complete candidate for the Dec. 7 window.

```sh
npm run deadline:devnet:check -- --terms /path/to/candidate.json
```

The proposed `execution.pricingPolicy` schema is:

| Field | Candidate value |
| --- | --- |
| `kind` | `"predict-fee-aware"` |
| `makerBufferBaseUnits` | Decimal string from `"0"` to `"499999"`, in six-decimal mUSDC base units per contract |
| `maxReferenceAgeSeconds` | Positive integer number of seconds |

The live service applies this policy directly: `longEntryYesPriceBaseUnits = clamp(mark + buffer)` and `shortEntryYesPriceBaseUnits = clamp(mark - buffer)`, so the taker pays the buffer on either side and the maker's escrow moves the other way. The preflight requires more than one quote TTL before cutoff, an open and liquid sample within the selected age limit, and a pool close strictly after the observation ends. The maker's spendable mUSDC must cover the full reservation cap; its SOL must cover rent and the RPC fee estimate for one unsigned three-signer open. This is a snapshot, not a reservation or proof of wallet control.

| Exit code | Meaning |
| --- | --- |
| `0` | The default report ran successfully, or a candidate returned `checks-passed`. `quotesEnabled` reports the candidate's own `status`; the default report stays a draft and `false`. |
| `2` | With `--terms`, the candidate returned `blocked`. Review `readiness.blockers` for missing or invalid terms, reference constraints, or low funding. |
| `1` | Invalid invocation or terms file, or a check could not be completed (for example, an RPC read or fee estimate failed). |

The [read-only adapter](devnet-chain.cjs) also reads funding, rent, fees, and fill status. It checks signature history again after finalized blockhash expiry and requires absence of the position at that finalized slot before reporting expiry. A read error is not proof of failure. Funding reads honor the last reconciled slot before reservations can be reused.

The live mount exists ([`server/deadline-service.mjs`](../../server/deadline-service.mjs) and `npm run deadline:serve`), but accepting real fills still requires an approved schedule, a funded maker, an independent resolver and a passing preflight. Public ingress protections and the positions/claim routes are still pending.
