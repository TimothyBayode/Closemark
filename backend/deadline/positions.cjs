const { createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync } = require('@solana/spl-token')
const { Transaction } = require('@solana/web3.js')
const { COLLATERAL, ONE_USDC, claimInstruction, decodePosition, refundInstruction, vaultAccounts } = require('../../scripts/lib/deadline.cjs')
const { explorer } = require('../../scripts/lib/devnet.cjs')
const { DeadlineError } = require('./errors.cjs')
const { verifyProof } = require('./observations.cjs')
const { address, isSecond, walletAddress } = require('./series.cjs')

const positionNotFound = () => new DeadlineError(404, 'POSITION_NOT_FOUND', 'No position matches the configured series at this address')
const rpcUnavailable = () => new DeadlineError(503, 'RPC_UNAVAILABLE', 'Could not read current chain state')

function matchState(account, key, { config, program, reference, makerKey, resolver, maxQuantity }) {
  if (!account?.owner.equals(program) || account.executable) return null
  let state
  try { state = decodePosition(Buffer.from(account.data)) } catch { return null }
  const { long, short, claims, status, quantity, entry, settlement, observationsHash } = state
  const hashIsSet = observationsHash.some(byte => byte !== 0)
  if (!['open', 'settled', 'refunded'].includes(status) || claims > 3 || (status === 'open' && claims !== 0)
      || (status === 'settled' ? settlement > ONE_USDC || !hashIsSet : settlement !== 0n || hashIsSet)
      || quantity < 1n || quantity > maxQuantity || entry < 1n || entry >= ONE_USDC
      || !state.reference.equals(reference) || !state.resolver.equals(resolver)
      || long.equals(short) || long.equals(resolver) || short.equals(resolver)
      || (!long.equals(makerKey) && !short.equals(makerKey))
      || !walletAddress(String(long)) || !walletAddress(String(short))
      || !Object.entries(config.schedule).every(([field, value]) => state[field] === value)
      || !state.vault.equals(vaultAccounts(program, key).vault)) return null
  return state
}

async function readPositions(terms, chain, addresses, options) {
  if (!['fixture', 'approved'].includes(terms.config.status)) throw positionNotFound()
  const keys = addresses.map(walletAddress)
  if (!keys.length || keys.some(key => !key) || new Set(addresses).size !== keys.length) {
    throw new DeadlineError(400, 'INVALID_REQUEST', 'Expected distinct position addresses')
  }
  let snapshot
  try { snapshot = await chain.readEscrows(keys, options) } catch { throw rpcUnavailable() }
  const { slot, chainTime, accounts } = snapshot ?? {}
  if (!isSecond(slot) || slot < (options?.minContextSlot ?? 0) || !isSecond(chainTime) || accounts?.length !== keys.length) throw rpcUnavailable()
  return keys.map((key, index) => {
    const state = matchState(accounts[index], key, terms)
    if (!state) throw positionNotFound()
    return { key, state, slot, chainTime }
  })
}

const sideOf = (state, wallet) => state.long.equals(wallet) ? 'long' : state.short.equals(wallet) ? 'short' : null
const claimed = (state, side) => Boolean(state.claims & (side === 'long' ? 1 : 2))
const refundEligible = ({ state, chainTime }) => state.status === 'open' && chainTime >= state.refundAfter
const payout = (state, side, price) => state.quantity * (side === 'long' ? price : ONE_USDC - price)
const exitPrice = state => state.status === 'settled' ? state.settlement : state.status === 'refunded' ? state.entry : null

function positionView({ config }, position) {
  const { key, state, slot, chainTime } = position
  const price = exitPrice(state)
  const settled = state.status === 'settled'
  return {
    seriesId: config.seriesId, cluster: config.cluster, positionAddress: String(key), positionUrl: explorer('address', key),
    vaultAddress: String(state.vault), status: state.status, slot, chainTime,
    long: String(state.long), short: String(state.short), resolver: String(state.resolver),
    referencePool: String(state.reference), collateralMint: String(COLLATERAL), schedule: { ...config.schedule },
    quantity: String(state.quantity), entryYesPriceBaseUnits: String(state.entry),
    settlementYesPriceBaseUnits: settled ? String(state.settlement) : null,
    observationsHash: settled ? state.observationsHash.toString('hex') : null,
    evidencePath: settled ? `/api/v1/deadline/positions/${key}/evidence` : null,
    refundEligible: refundEligible(position),
    collateralBaseUnits: { long: String(payout(state, 'long', state.entry)), short: String(payout(state, 'short', state.entry)) },
    claims: Object.fromEntries(['long', 'short'].map(side => [side, {
      claimed: claimed(state, side), payoutBaseUnits: price === null ? null : String(payout(state, side, price)),
    }])),
  }
}

function walletAction(kind, program, position, wallet) {
  const { key, state } = position
  if (kind === 'refund') {
    if (!refundEligible(position)) throw new DeadlineError(409, 'REFUND_NOT_ELIGIBLE', 'Only an open position past the refund deadline can be refunded')
    return { instructions: [refundInstruction(program, key)], amount: null }
  }
  if (kind !== 'claim') throw new TypeError('Expected a claim or refund action')
  const side = sideOf(state, wallet)
  if (!side) throw new DeadlineError(403, 'POSITION_WALLET_MISMATCH', 'Only a position participant can claim')
  const price = exitPrice(state)
  if (price === null) throw new DeadlineError(409, 'POSITION_NOT_FINALIZED', 'Settle or refund this position before claiming')
  if (claimed(state, side)) throw new DeadlineError(409, 'ALREADY_CLAIMED', 'This wallet already claimed its share')
  const destination = getAssociatedTokenAddressSync(COLLATERAL, wallet)
  return { instructions: [createAssociatedTokenAccountIdempotentInstruction(wallet, destination, wallet, COLLATERAL),
    claimInstruction(program, key, wallet)], amount: payout(state, side, price) }
}

async function actionTransaction(chain, payer, instructions) {
  let latest
  try { latest = await chain.getLatestBlockhash() } catch { throw rpcUnavailable() }
  if (!address(latest?.blockhash) || !isSecond(latest.lastValidBlockHeight)) throw rpcUnavailable()
  return new Transaction({ feePayer: payer, blockhash: latest.blockhash, lastValidBlockHeight: latest.lastValidBlockHeight }).add(...instructions)
}

function createPositionService({ terms, chain, readEvidence }) {
  const read = async key => (await readPositions(terms, chain, [key]))[0]
  return {
    getPosition: async key => positionView(terms, await read(key)),
    async getEvidence(key) {
      const { state } = await read(key)
      const missing = () => new DeadlineError(404, 'EVIDENCE_NOT_FOUND', 'No settlement evidence has been published for this position')
      if (state.status !== 'settled' || !readEvidence) throw missing()
      const hash = state.observationsHash.toString('hex')
      try {
        const proof = verifyProof(terms, await readEvidence(hash))
        if (proof.hash !== hash || proof.price !== state.settlement) throw new Error()
        return proof.report
      } catch (error) {
        if (error.code === 'ENOENT') throw missing()
        throw new DeadlineError(503, 'EVIDENCE_UNAVAILABLE', 'Published evidence does not currently verify against the finalized position')
      }
    },
    async preparePositionAction(key, kind, payer) {
      const wallet = walletAddress(payer)
      if (!wallet) throw new DeadlineError(400, 'INVALID_REQUEST', 'Expected a wallet public address')
      const position = await read(key)
      const { instructions, amount } = walletAction(kind, terms.program, position, wallet)
      const tx = await actionTransaction(chain, wallet, instructions)
      return { kind, positionAddress: key, feePayer: payer, lastValidBlockHeight: tx.lastValidBlockHeight,
        claimBaseUnits: amount === null ? null : String(amount), transactionBase64: tx.serialize({ requireAllSignatures: false }).toString('base64') }
    },
  }
}

module.exports = { readPositions, positionView, sideOf, claimed, walletAction, actionTransaction, createPositionService }
