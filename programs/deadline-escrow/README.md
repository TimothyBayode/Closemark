# Closemark deadline escrow

Two wallets co-sign a match on Solana, locking complementary amounts of devnet mUSDC in one transaction. Each contract is backed by exactly 1 mUSDC. If the match price is 60¢ and the settlement mark is 52¢, the long receives 52¢ per contract and the short receives 48¢. The underlying PREDICT outcome market stays open through the deadline window.

The two-wallet command below is a protocol test. Closemark's wallet-authenticated pilot supplies the opposite side from a funded maker. For positions opened by that API, use the [independent resolver and payout commands](../../backend/deadline/integration-guide.md#independent-resolver-and-payouts), not the legacy two-wallet command.

See the [Fed devnet quote/fill API](../../backend/deadline/quote-fill-api.md) for the local pilot, proposed public flow and series terms.

## Build and test

Use Node 24 and Agave 4.4.2 with `cargo-build-sbf` on a host supported by LiteSVM. The local suite runs the compiled program for the protocol tests and for backend-generated long and short fills. It verifies one trader signature per fill, maker-funded rent and fees, both token debits and the vault credit, and retry after a lost response. It then settles one fill with a separate resolver, refunds the other through a fee payer who is not a participant, and executes each wallet-built claim against SPL Token. Both vaults end at zero. No devnet RPC or wallet is required.

```sh
npm ci
cargo build-sbf --manifest-path programs/deadline-escrow/Cargo.toml -- --locked
npm run test:deadline
```

## Run a devnet round

Use two keypairs with devnet mUSDC. The long wallet pays transaction fees and rent. Keep keypair files outside the repo.

The project has a [deployed devnet program](https://explorer.solana.com/address/6ufYtSkbXJmPu6Eq2y8qs3PXX9Z7ch9oXa9ABKx1hb2s?cluster=devnet). Set `PROGRAM_ID` to `6ufYtSkbXJmPu6Eq2y8qs3PXX9Z7ch9oXa9ABKx1hb2s` to use it. If deploying your own copy, set it to the address printed by:

```sh
solana --url devnet --keypair "$LONG_KEYPAIR" program deploy \
  programs/deadline-escrow/target/deploy/closemark_deadline.so
```

```sh
npm run deadline:devnet -- --program "$PROGRAM_ID" \
  --long-keypair "$LONG_KEYPAIR" --short-keypair "$SHORT_KEYPAIR"
```

The demo defaults to 100 contracts and the Fed rate-cut pool used by `predict:devnet`. Use `--market` to select a different PREDICT devnet pool or `--contracts` to change the size. The demo prints the match, settlement, and claim transaction links and checks both wallets' payout balances. Resume an interrupted round with `--position <address>` and the original wallets.

## Settlement and evidence

- The program checks the PREDICT pool and mUSDC mint, requires both signatures before the cutoff, and records the agreed resolver and timestamps. It accepts one settlement from that resolver, after the window ends and before the refund deadline. Each wallet can claim once.
- The demo checks the confirmed PREDICT account every 15 seconds for a five-minute window. It time-weights the YES prices using block timestamps, requires at least two contributing observations, rejects coverage gaps over 40 seconds, and requires at least 5 tokens in each time-adjusted reserve for each contributing observation. It rounds the average down to a millionth of one mUSDC.
- The long is the named resolver in this demo. The program stores the settlement price and SHA-256 of the evidence JSON printed by the command. The resolver attests to the observations; the escrow program does not independently verify their history. The same JSON can be re-averaged and hashed to audit the posted mark.
- If a valid mark is unavailable, the position becomes eligible for a permissionless refund 90 seconds after the observation window closes. Rerun with `--position` at that point so both wallets can claim their original deposits.

## Verified Fed rate-cut round

On Dec. 1, 2026, the [devnet position](https://explorer.solana.com/address/2BvcMAcajTwcqGKwatkkCmQRPucGKMKXDjfQNuwc5Dm6?cluster=devnet) locked 100 mUSDC for 100 matched contracts. The five-minute window ended at 17:15:27 UTC. The [observations](fed-devnet-observations.json) reproduce the 44.2486¢ settlement and the on-chain evidence hash (`c9905096ef9203a551937e39ef6435008da28e4edbef2b358c5aadfb9af72474` after parsing and reserializing with `JSON.stringify`).

[Match](https://explorer.solana.com/tx/3w3BXar9cnN2CzJT3kyqwANCyadVCafBWC6T9ZRBFn6VdRzmdMWZ7PvuoQ2wQrJ8cqzPKZZEaUXaerQ6fzgs4oUz?cluster=devnet) · [Settlement](https://explorer.solana.com/tx/hVoH1aFzRfhuTEjzSX3dgue5xnMKjtMFPjC1avMyHFDg2rAHyLqcvHUJsXbJ7nNjxscR1HNRhT9beWnAR71kBRq?cluster=devnet) · [Long claim: 44.2486 mUSDC](https://explorer.solana.com/tx/5PNRLXYGXszjFEpiaD5HzLaTfYAv8KckyTdsKa6C8KuRDwNfzH68GTReHuUR2QLg77CsPdcxDs5U8YKSZGtd8JH5?cluster=devnet) · [Short claim: 55.7514 mUSDC](https://explorer.solana.com/tx/64s7ciULVSGCNYk2rucyUhg288Ko5i9nATJWaBwrwkhDT3Fm8xhbvmrceRvTzAHJ9rwpdjhDSpJYtwy6jg66tMqv?cluster=devnet)
