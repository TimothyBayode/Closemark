# Deadline backend handoff

**The Fed series is a draft.** Do not start a devnet pilot, approve terms, or broadcast without separate execution approval. The backend and resolver can be tested without a browser; Timothy owns the staging deployment and browser integration. Use the [API contract](quote-fill-api.md#http-interface) from this backend branch, not an endpoint shape from another branch.

## Configure the backend and staging

| Setting | Who needs it | Purpose |
| --- | --- | --- |
| Node.js 24+ and `npm ci` | Pilot, CLI, offline tests | Includes Node's SQLite module. The native escrow suite also needs a supported Linux/macOS host with Solana SBF tools. |
| `CLOSEMARK_DEVNET_RPC_URL` | Backend and operator CLIs only | Optional, defaults to `https://api.devnet.solana.com`. The adapter verifies devnet genesis, program IDs and the mint. Keep credential-bearing URLs out of browser config and logs. |
| `CLOSEMARK_DEADLINE_PILOT_TOKEN` | Pilot and trusted reverse proxy only | Private random URL-safe value, 32–128 characters. In trusted-local mode only, the operator client also uses it as the Bearer token. This is not a wallet session token. |
| `--terms` | Pilot and CLIs | Read-only preflight takes the draft; execution and resolver CLI take a separate local approved copy. Use identical public terms wherever the series is operated. |
| `--maker-keypair`, `--db`, `--port` | Pilot | Matching devnet signer (private file, mode `600`) and one persistent bound quote DB (private directory, mode `700`), both outside the repo. One process/DB per dedicated maker. Port defaults to `8787` on `127.0.0.1`. |
| `--public-origin`, `--allow-wallet` | Staging operator | Actual HTTPS app origin (no path), and repeatable public addresses of authorized testers. Gate the entire API path at the proxy as well. Do not use unrestricted wallet admission for the pilot. |
| `--evidence-dir` | Collector and optionally pilot | Existing directory for canonical, public proof files named by hash. The pilot needs only read access to the published proofs, never the resolver's journal or key. |

The browser needs **no new secret or environment variable** for the deadline API. Request relative `/api/v1/deadline/...` URLs on the authorized staging origin. The hosting owner must provide a same-origin route to a trusted proxy that can reach the loopback process, restrict the entire route to testers, and [configure the private proxy headers](quote-fill-api.md#allow-designated-browser-testers). Preserve the browser's `Authorization` and `Origin`; don't use `Authorization` for a second gateway login. If the acceptance CLI needs access, use an approved noninteractive route (for example, the same gated network), not a public bypass. Validate the access gate separately from wallet authentication. Block new quotes when the approved test window ends; keep the gated fill status and payout routes reachable for reconciliation and claims. Retain the quote database and receipt IDs.

## Wire the browser

1. Use `GET /series/fed-cut-dec-2026-devnet-v1` under the API prefix to show schedule, available size and the **reference** YES mark separately from the executable entry. Read amounts as integer strings (use `BigInt`); show a trading action only for the connected devnet wallet and an open, executable series. Handle `draft`, `closed`, `unavailable` and zero size without showing an active ticket.
2. Request a challenge for the connected wallet. Verify the decoded bytes describe the expected origin, devnet account, challenge and expiry before prompting `solana:signMessage`. Encode the signature as standard base64 and exchange it for the wallet session. Keep the session in memory. On wallet switch, clear the session and unsent approval; on `401 WALLET_AUTH_REQUIRED`, sign in again with the same wallet to resume a pending fill.
3. Request `{ seriesId, trader, side, quantity }`, e.g. quantity `"1"`. Show the firm YES entry, wallet collateral, position and expiry. Before prompting, validate the transaction against the quote and configured series, including program, participants, resolver, reference, mint, fee payer, schedule, vault, quantity, entry, recent blockhash and exact three [open instructions](transactions.cjs). The [CLI validator](accept-devnet.cjs) is a reference. A wallet must support `solana:signTransaction` for a legacy transaction on `solana:devnet`. It signs only its own slot and returns the unchanged partially signed transaction. Submit the bytes to the fill endpoint; **do not** broadcast the open from the browser.
4. Persist the quote ID and public position/signature for recovery. Poll the same fill's `GET` while pending (e.g. every 2.5 seconds with backoff), and on uncertain submission. If a submission must be replayed, use the **same** quote ID and same signed bytes, not a replacement quote. An HTTP timeout or temporarily missing result is not evidence of failure. Show finalized status and link to `https://explorer.solana.com/tx/{signature}?cluster=devnet`. The maker pays SOL for the open.
5. Read `/positions/:address` for payout eligibility, original collateral and each side's claim state. After settlement, use `evidencePath` for the mark's evidence. To claim or trigger a refund, request the corresponding unsigned transaction with `wallet` equal to the session address. Verify the instructions, position and fee payer, then let that wallet sign and submit **directly to devnet**. There is no maker co-sign on payout actions. Show the transaction signature and reload the finalized position; `refund` must execute before either wallet can claim its returned deposit. The maker operator can use the CLI for its own claim; do not load the maker key in the browser.

## Acceptance checklist

### Verified in the Dec. 5 handoff

| Check | Result |
| --- | --- |
| Portable backend suite | 55 passed. Actual Solana signatures, loopback HTTP and SQLite; simulated RPC and token movements. |
| Compiled escrow suite | 7 passed in isolated Linux with Node 24 and LiteSVM. Tested the finalized devnet deployment (deployment slot `528375379`, copied using read-only RPC), **not** a fresh SBF build from source. Escrow and SPL Token instructions ran locally, including an independent settlement, a refund and exact claims for both sides. |
| Read-only devnet | The candidate preflight returned `checks-passed` and `quotesEnabled: false`. The finalized Clock was readable. Recheck immediately before any approved test. |
| Live devnet and browser | Not run. No pilot was started and no transaction was submitted. |

### No devnet writes

- Run `npm run test:deadline:backend` on this branch. It uses signed Solana wire messages, real loopback HTTP and SQLite, but simulated chain execution and receipts. It does not use funded wallets or call a live network.
- On a supported host, build the escrow with `cargo build-sbf --manifest-path programs/deadline-escrow/Cargo.toml -- --locked`, then run `npm run test:deadline`. This runs the escrow and SPL Token locally. Termux/Android does not have the `litesvm` native dependency.
- Verify the staging access gate (an uninvited client is denied; no direct backend access) while trading is disabled. The frontend can mock the [API shapes](quote-fill-api.md#http-interface) for draft, quote expiry, `pending`, finalized and rejected states without a pilot.
- Just before an approved test, rerun `npm run deadline:devnet:check -- --terms "$CANDIDATE"` and recheck the funded wallets. Require `checks-passed` and `quotesEnabled: false`. Verify the exact UTC schedule and leave ample time for finality before cutoff. The local Dec. 7 proposal is not an authorization and must not become the page's preview schedule by default.

### Only after explicit execution approval

1. Agree the exact schedule, wallet addresses, allowlist, test window, allowed number and side of fills, and exit plan. For both one-contract sides, two separate vaults lock **2 mUSDC total**. The maker needs SOL for both opens and mUSDC for the configured reservation cap; the trader should have at least 2 mUSDC and SOL for its own claims. The resolver needs devnet SOL, not mUSDC. The reservation cap limits outstanding maker collateral reservations; it is **not** a lifetime fill budget. Send only the explicitly approved fills.
2. Leave both drafts unchanged. Make a separate local approved copy. Use the [gated pilot setup](quote-fill-api.md#run-an-approved-local-devnet-pilot), passing the authorized origin, wallet allowlist and evidence directory when needed. Use a persistent private quote database and follow the signer practices above; never proxy trusted-local mode. A successful read of the actual series and a wallet challenge on staging proves connectivity, not a fill. An unlisted wallet must fail sign-in.
3. After authorization, run the [funded acceptance CLI](quote-fill-api.md#funded-devnet-acceptance) through the gated HTTPS route or exercise the browser with the same checks. The CLI takes `--side long`, `short`, or `both` (Long first), and only submits with `--submit`. **Do not open twice** via CLI and browser under one two-fill approval; choose the approved client for each open. The CLI independently verifies finalized escrow terms, both wallet debits, the vault credit and that the same signed replay returns the original signature and position. A trusted-local result does not validate the staging route.
4. Keep one receipt per authorized side: cluster, side, quantity `1`, quote ID, position, finalized signature, maker and trader mUSDC debits, and vault credit `1000000`. Check that stale/altered approvals and cross-wallet requests are rejected in the offline suite rather than broadcasting deliberately invalid transactions. For an ambiguous send, reconcile the printed original position and signature before proceeding. Quote availability and an Explorer link alone are not proof of a finalized fill.

## Independent resolver and payouts

Before locking funds, name an operator who independently controls the **exact resolver public address in the approved terms**. Keep that key separate from the maker and trader, in a private file outside the repo. The collector has no key; it can run on the resolver host, read only from the configured devnet pool, and publish the evidence for another host to serve. The legacy `deadline:devnet` demo uses Long as resolver and must not be used on these pilot positions.

Rehearse the lifecycle offline first. The following templates require approved terms and actual position addresses; only the explicitly approved commands with `--submit` can send.

1. **Collect.** Start shortly before the window (within 40 seconds, allowing a confirmed carry-in sample) and keep the host clock synchronized. Pass an existing private directory for the journal and an existing dedicated directory for public proofs. Resume the same command with the same journal/window after interruption; don't fill gaps by hand. The journal binds to the window, uses an exclusive lock, and retains confirmed slots and block timestamps on disk. Collection requires in-window coverage (at least two contributing observations, ≤40-second gaps, and sufficient reserves); the first sample at or after the end seals the report. A stale/closed/thin pool or insufficient coverage is not permission to invent a mark. If no valid proof can be produced in time, follow the refund plan.

   ```sh
   npm run deadline:devnet:resolve -- collect --terms "$APPROVED" --journal "$JOURNAL" --evidence-dir "$EVIDENCE_DIR"
   ```

2. **Settle.** The collector prints the rounded-down time-weighted YES mark, SHA-256 and artifact path. The independently controlled resolver checks the artifact and approved positions. It signs only settlement, not the open or either claim. `settle` can take one or two `--position` flags; two due positions with the same proof may be settled atomically. The transaction has to land at or after observation end and strictly before `refundAfter`. Successful status requires finality and matching on-chain mark/hash. Copy the unchanged `${observationsHash}.json` to the pilot evidence directory if it runs on another host. The program trusts the resolver's attestation; it does not independently fetch or validate the observation history.

   ```sh
   npm run deadline:devnet:resolve -- settle --terms "$APPROVED" --position "$POSITION" --evidence "$PROOF" --keypair "$RESOLVER_KEYPAIR" --submit
   ```

3. **Refund if left open.** On an open position where the Solana Clock has reached `refundAfter`, an assigned fee payer can submit `refund`. This changes status only. A settled position is not eligible and a refund is not automatic. To prove both exit paths with exactly two opens, agree in advance to settle one and leave the other open for refund. If both are meant to settle, test refund separately.

   ```sh
   npm run deadline:devnet:resolve -- refund --terms "$APPROVED" --position "$POSITION" --keypair "$REFUND_PAYER_KEYPAIR" --submit
   ```

4. **Claim.** Each participant signs one claim per position, through the wallet action or the CLI with its own signer. The CLI compares both the vault debit and the claimant ATA credit to the on-chain entitlement. Save settlement/refund/claim Explorer receipts, the evidence hash when settled, both claim flags and the test vault's zero ending mUSDC balance. Claims return collateral, not the account rent. `status` is a read-only command with the same `Position` view (no keypair or `--submit` needed).

   ```sh
   npm run deadline:devnet:resolve -- claim --terms "$APPROVED" --position "$POSITION" --keypair "$CLAIMANT_KEYPAIR" --submit
   ```

The operator CLI prints the signature and last-valid block height **before** sending and does not automatically create a replacement. If the response or finality read is lost, check that exact signature, wait for finality or definitive expiry, and inspect the finalized position before submitting anything else. A matching already-applied action is reported without a send, not as a new receipt. Program state prevents settlement/refund twice and claim bits prevent a second payout.
