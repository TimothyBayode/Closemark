# Deadline positions and claim reads

`GET /positions` is **implemented and served** by the live deadline mount
([`backend/deadline/positions.cjs`](positions.cjs)); the separate claim routes below remain a
proposal and are not served. The market page reads the list through
[`hooks/use-deadline-positions.ts`](../../hooks/use-deadline-positions.ts) and falls back to "positions are
not published" only when the route answers `404`/`501 POSITIONS_UNAVAILABLE`.

Claiming today uses the older unsigned payout route in
[`quote-fill-api.md`](quote-fill-api.md#position-and-payout-rules) (`claim-transaction` /
`refund-transaction`), where the wallet signs and submits by itself. The `/claim` and `/claim/fill`
calls in this document are what the current frontend still expects, so wiring them is the remaining work.

All amounts are integer base-unit strings (mUSDC has six decimals), addresses are base58, timestamps are Unix seconds.

## `GET /positions?trader=<address>&seriesId=<id>`

Reads the positions a wallet holds in one series. The service indexes the quote store for that
wallet's submitted and confirmed openings and then reads every escrow account on chain, so the result survives
a restart and never lists a position the program does not hold. It is an index, not a chain-wide scan: a
brand-new quote database cannot discover positions opened by another instance.

```json
{
  "positions": [
    {
      "positionAddress": "39wC...UBdV",
      "seriesId": "fed-cut-dec-2026-devnet-v1",
      "trader": "<address>",
      "side": "long",
      "status": "open",
      "closable": true,
      "quantity": "10",
      "entryYesPriceBaseUnits": "441800",
      "traderCollateralBaseUnits": "4418000",
      "makerCollateralBaseUnits": "5582000",
      "openedAt": 1796500000,
      "transactionSignature": "<open signature>",
      "settlement": null,
      "close": null,
      "claim": { "claimable": false, "payoutBaseUnits": null, "claimed": false, "claimSignature": null },
      "refund": { "eligible": false, "refunded": false, "refundSignature": null }
    }
  ],
  "observedAt": 1796500060
}
```

After settlement the same position carries:

```json
{
  "settlement": {
    "markBaseUnits": "442486",
    "settledAt": null,
    "transactionSignature": null,
    "observationHash": "c9905096ef9203a551937e39ef6435008da28e4edbef2b358c5aadfb9af72474",
    "observations": null,
    "evidenceUrl": "/api/v1/deadline/positions/<positionAddress>/evidence"
  },
  "claim": { "claimable": true, "payoutBaseUnits": "4424860", "claimed": false, "claimSignature": null },
  "refund": { "eligible": false, "refunded": false, "refundSignature": null }
}
```

Rules the frontend relies on:

- `openedAt` is the quote issue time, `null` when it cannot be derived.
- `settlement.settledAt` and `settlement.transactionSignature` are `null` for now: the resolver settles
  independently and the quote service does not record that receipt. `settlement.markBaseUnits`,
  `observationHash` and `evidenceUrl` come from the finalized position account.
- `closable` says whether the finalized position is open and before the observation-window end. Request a [firm close quote](quote-fill-api.md#early-close) to check the deployment and get the executable exit price.
- An early close sets `status: "closed"` and `close: { priceBaseUnits, transactionSignature }`. `settlement` stays `null` because a close has no resolver observation. The close signature is available for a finalized close recorded by this service. Service-quoted closes pay both wallets atomically, so `claim.claimed` is already `true` and `claim.claimable` is `false`.
- `claim.claimable` is true on a settled or closed position with an unclaimed payout. `refund.eligible` is true only for an open position at or after `refundAfter`. The evidence endpoint serves the canonical resolver observations if they have been published.
- An unknown series is `404 SERIES_NOT_FOUND`; a series with no positions is `200` with `positions: []`.
- If this route is not mounted, answer `404` or `501` with code `POSITIONS_UNAVAILABLE`. The UI distinguishes that from "the wallet holds nothing".

## `POST /positions/<positionAddress>/claim`

Builds the wallet-signed payout (or permissionless refund) transaction for one position.

Request: `{ "trader": "<address>" }`

Response:

```json
{ "positionAddress": "39wC...UBdV", "transactionBase64": "<serialized>", "expiresAt": 1796500060 }
```

The service binds the intent to the position and the trader, refuses a second claim for a settled-and-paid position (`ALREADY_CLAIMED`), a payout before settlement (`NOTHING_TO_CLAIM`) and a refund before grace (`REFUND_NOT_DUE`). It never signs the user's payout.

## `POST /positions/<positionAddress>/claim/fill`

Submits the signed transaction.

Request: `{ "signedTransactionBase64": "<serialized>" }`

Response is the same shape as a fill:

```json
{ "positionAddress": "39wC...UBdV", "status": "pending", "transactionSignature": null, "error": null }
```

`status` is `pending | confirmed | failed`. Retrying the same signed bytes after a dropped response must not pay twice: the program already allows one claim per wallet per position, and the service should return the recorded result for a replayed submission.

## What the frontend does with it

- `hooks/use-deadline-positions.ts` polls `GET /positions` every 15 s while a wallet is connected and polls the close fill after approval.
- `components/markets/deadline-positions.tsx` shows the settlement mark or executed close price, payout and receipt. **Close position** previews the exit price, payout and P&L before the wallet approval. It doesn't require a separate claim.
- `components/markets/settlement-evidence.tsx` recomputes the mark and evidence hash from the published observations and compares them to the on-chain hash.
