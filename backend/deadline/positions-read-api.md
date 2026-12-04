# Deadline positions and claim reads (frontend proposal)

The frontend can open a position against a quote today, but it cannot reload it: `quote-fill-api.md` defines series, quotes and fills, and nothing that answers "what does this wallet hold, and can it be paid out?". This document proposes the read/claim route the market page already calls. It is a proposal for the backend owner — no endpoint here is served yet, and the UI says "not published" when the route is missing.

All amounts are integer base-unit strings (mUSDC has six decimals), addresses are base58, timestamps are Unix seconds.

## `GET /positions?trader=<address>&seriesId=<id>`

Reads the positions a wallet holds in one series. The service derives them from the escrow program, not from a local database, so a restarted service returns the same set.

```json
{
  "positions": [
    {
      "positionAddress": "39wC...UBdV",
      "seriesId": "fed-cut-dec-2026-devnet-v1",
      "trader": "<address>",
      "side": "long",
      "quantity": "10",
      "entryYesPriceBaseUnits": "441800",
      "traderCollateralBaseUnits": "4418000",
      "makerCollateralBaseUnits": "5582000",
      "openedAt": 1796500000,
      "transactionSignature": "<open signature>",
      "settlement": null,
      "claim": null,
      "refund": null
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
    "settledAt": 1796145400,
    "transactionSignature": "<settle signature>",
    "observationHash": "c9905096ef9203a551937e39ef6435008da28e4edbef2b358c5aadfb9af72474",
    "observations": [{ "slot": 528375568, "time": 1796144981, "minReserve": 91883864, "yesMicros": 442486 }],
    "evidenceUrl": null
  },
  "claim": { "claimable": true, "payoutBaseUnits": "4424860", "claimed": false, "claimSignature": null },
  "refund": { "eligible": false, "refunded": false, "refundSignature": null }
}
```

Rules the frontend relies on:

- `claim.claimable` is true only after a valid settlement, when the payout has not been claimed. `refund.eligible` is true only after `refundAfter`.
- `settlement.observations` is the canonical list the resolver hashed, in increasing confirmed-slot order. The page recomputes the time-weighted mark and SHA-256 from it and flags a mismatch, so publish exactly what was attested.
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

- `hooks/use-deadline-positions.ts` polls `GET /positions` every 15 s while a wallet is connected, and walks a claim through build → wallet signature → submit → confirmation.
- `components/markets/deadline-positions.tsx` lists the positions, shows the settlement mark and payout, links receipts, and only offers **Claim payout** when `claim.claimable && !claim.claimed`.
- `components/markets/settlement-evidence.tsx` recomputes the mark and evidence hash from the published observations and compares them to the on-chain hash.
