# Issue: spot trade fails with "The wallet changed the transaction"

**Reported:** 2026-12-04, by Timothy (runtime observation, devnet)
**Area:** spot trading on `/markets/:slug` — wallet signing, not the PREDICT program
**Status:** spot signing fix covered by a local regression test for all four directions

## Symptom

After pressing the trade button in the spot ticket, the UI stops with:

> The wallet changed the transaction. Refresh the quote and try again.

No transaction is submitted and no position changes. The same message is thrown from
[`contexts/wallet-context.tsx`](../../contexts/wallet-context.tsx) `walletSigner()`:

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

## Update 2026-12-06 (2)

Root cause identified from the futures ticket and confirmed by a Phantom console capture.

**Phantom rewrites the compute-budget instructions while signing.** Captured for a spot swap:

```
beforePrograms: [ComputeBudget, ATA, ATA, PREDICT]
afterPrograms:  [ComputeBudget, ComputeBudget, ATA, ATA, PREDICT]
```

Both messages are identical up to byte 548, i.e. fee payer, blockhash and account keys are
untouched — Phantom only adds/replaces CU instructions. The first fix accepted *appended*
CU instructions, but because Phantom also *replaces* the existing one, the ordered-subsequence
check failed and the client still threw.

Fixed on both sides by ignoring compute-budget instructions entirely and requiring every other
instruction to be identical (program, accounts in order, data), with the same fee payer and
blockhash:

- client: the wallet message comparison in [`contexts/wallet-context.tsx`](../../contexts/wallet-context.tsx)
- service: [`backend/deadline/transactions.cjs`](../../backend/deadline/transactions.cjs). When the wallet's
  transaction is accepted, the service re-signs the position slot over that message (the per-quote
  position keypair is kept in the quote store; it only authorises creating the position account) and
  then the maker co-signs. Escrow funds stay with the program PDA.
- Regression test: "compute-budget instructions added by the wallet still fill the quoted terms"
  (`npm run test:deadline:backend`, 63/63).

Nothing else in the wallet's transaction is tolerated: an edit to any account, amount or program
still raises `QUOTE_MISMATCH` / "The wallet changed the transaction".

## Follow-up: spot ATA setup still triggered a mismatch

The PREDICT SDK builds the spot transaction from individual instructions. An associated token
account instruction can list the same wallet as both a writable signer (payer) and a read-only
non-signer (owner). Solana combines those flags across the compiled message, so decoding the
signed message marks both occurrences as writable signers. When Phantom rewrote the compute
budget, the fallback compared the original per-instruction flags with the compiled flags and
rejected a valid swap. Futures already start from a serialized quote, so both sides of that
comparison had compiled flags.

The [legacy comparison](../../lib/legacy-wallet-transaction.ts) now decodes the approved message
before comparing it with the wallet's return. It still checks the fee payer, blockhash, and the
full ordered set of non-compute-budget instructions, including account permissions and data.
Run `node --test scripts/spot-wallet.test.cjs` to verify all four SDK swap directions and rejection
of altered trades.

Public devnet RPC rate limiting is separate from signing. On HTTP 429, the browser's PREDICT
client backs off across spot and market reads and uses `Retry-After` when it is available.

## Update 2026-12-06 (1)

The first pass after the initial report, replacing the throw with a narrow allowance:

1. `walletSigner` now accepts **only** the documented wallet behaviour of appending
   `ComputeBudget` instructions (priority fee / CU limit) while signing. The check requires
   the fee payer, blockhash and every original instruction (program, accounts in order,
   data) to be unchanged; any other difference still throws. If this is the cause, spot
   trading works and dev builds log `[wallet] kept the added compute-budget instruction from <wallet>`.
2. If it still fails, dev builds now log `[wallet] the wallet changed the transaction while
   signing` with the wallet name, both message lengths, the first differing byte, the
   program-id lists and both base64 messages. That console entry is what we need.

Still needed: which wallet (and version) Timothy used, and that console entry. If the
difference is not a compute-budget instruction, the remaining candidates are a wallet that
upgrades legacy to versioned, or one that rewrites the blockhash; both need a deliberate
decision rather than a looser check.
