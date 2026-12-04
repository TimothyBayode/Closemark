# Issue: spot trade fails with "The wallet changed the transaction"

**Reported:** 2026-12-04, by Timothy (runtime observation, devnet)
**Area:** spot trading on `/markets/:slug` — wallet signing, not the PREDICT program
**Severity:** blocker for the spot demo path

## Symptom

After pressing the trade button in the spot ticket, the UI stops with:

> The wallet changed the transaction. Refresh the quote and try again.

No transaction is submitted and no position changes. The same message is thrown from
[`contexts/wallet-context.tsx`](../contexts/wallet-context.tsx) `walletSigner()`:

```ts
const message = legacy ? transaction.serializeMessage() : transaction.message.serialize()
const [signed] = await wallet.features['solana:signTransaction'].signTransaction({ account, chain: CHAIN, transaction: bytes })
...
if (message.length !== signedMessage.length || message.some((byte, index) => byte !== signedMessage[index])) {
  throw new Error('The wallet changed the transaction. Refresh the quote and try again.')
}
```

So the wallet returned a transaction whose **message bytes differ** from the one it was
asked to sign (signatures are excluded from the comparison). The guard itself is correct —
it exists so the app never treats a modified transaction as the approved one — but a
wallet doing this in normal use makes spot trading impossible with that wallet.

## What is not known yet

- Which wallet (Phantom / Solflare / Backpack / other) and version.
- Whether the failure is 100% reproducible or only on some trades.
- Whether the difference is one byte, a length change, or a whole extra instruction.
  The current guard throws away both messages, so there is nothing to compare after the fact.

## Suggested next steps

1. **Capture both messages before throwing.** In the mismatch branch, log (dev builds only,
   never in production) the base64 of `message` and `signedMessage`, plus their lengths and
   the first differing index. One reproduction is enough to identify the pattern.
2. **Reproduce** on `/markets/fed-rate-cut` (or any catalog market) with the wallet in
   question, and note wallet name/version from the browser extension.
3. **Compare against a known-good wallet.** If another wallet signs the same transaction
   unchanged, the bug is wallet-specific and needs a wallet allowlist/denylist or a
   documented limitation rather than an app change.

### Likely causes, in order of suspicion

1. The wallet injects an instruction of its own (priority-fee / compute-budget is the usual
   one) during `solana:signTransaction`. Some wallets only do this when a fee estimate is
   low or when "priority fees" is enabled in wallet settings.
2. The wallet rebuilds a *legacy* transaction as a versioned one (or vice versa), changing
   the message header/version byte. The ticket builds legacy transactions; a wallet that
   always returns v0 would trip this guard even with identical instructions.
3. The wallet rewrites the blockhash or fee payer (some simulate first and re-sign).
4. A bug in our own comparison for one of the two paths — worth ruling out by asserting the
   message round-trips unchanged when we sign the same bytes with a local keypair in a
   test. `scripts/predict-devnet.cjs --swap` signs through a local keypair, so it can serve
   as the reference.

## Reproduction recipe

```sh
npm run dev            # mounts the live deadline series when .keys/ exists
# open /markets/fed-rate-cut, connect the wallet, buy YES on the spot ticket
```

## Acceptance

- A spot trade signs and submits unchanged through the wallet(s) we support, or
- the failure is explained (wallet behaviour), documented for users, and the ticket shows a
  clear "this wallet rewrites transactions, use X" message instead of a generic error.

## Notes

- The same `walletSigner` is used by the deadline futures ticket, so any fix or limitation
  applies to both products.
- Do not weaken the comparison to "signature exists and transaction deserialises": that
  would let a wallet move funds in a transaction the user did not approve.
