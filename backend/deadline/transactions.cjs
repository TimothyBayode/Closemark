const { utils } = require('@anchor-lang/core')
const { createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync } = require('@solana/spl-token')
const { Keypair, PACKET_DATA_SIZE, PublicKey, SystemProgram, Transaction } = require('@solana/web3.js')
const { COLLATERAL, POSITION_LEN, claimInstruction, closeInstruction, decodePosition, openInstruction, vaultAccounts } = require('../../scripts/lib/deadline.cjs')
const { DeadlineError } = require('./errors.cjs')

const partialBase64 = tx => tx.serialize({ requireAllSignatures: false }).toString('base64')
const deserialize = text => Transaction.from(Buffer.from(text, 'base64'))

const COMPUTE_BUDGET_PROGRAM = 'ComputeBudget111111111111111111111111111111'

function sameInstruction(a, b) {
  return a.programId.equals(b.programId) && a.data.equals(b.data)
    && a.keys.length === b.keys.length
    && a.keys.every((key, index) => key.pubkey.equals(b.keys[index].pubkey)
      && key.isSigner === b.keys[index].isSigner && key.isWritable === b.keys[index].isWritable)
}

/**
 * True when the supplied transaction carries exactly the quoted instructions
 * once compute-budget instructions are ignored. Phantom adds its own CU price
 * and limit while signing; those only affect the fee, so every instruction
 * that can move funds must still be identical and in the same order.
 */
function sameEscrowInstructions(quoted, supplied) {
  const value = transaction => transaction.instructions
    .filter(instruction => instruction.programId.toBase58() !== COMPUTE_BUDGET_PROGRAM)
  const before = value(quoted)
  const after = value(supplied)
  return before.length === after.length && before.every((instruction, index) => sameInstruction(instruction, after[index]))
}

function createOpenTransaction({ program, maker, trader, resolver, reference, position, side, quantity, entry, schedule, latest, positionRent }) {
  const long = side === 'long' ? trader : maker
  const short = side === 'short' ? trader : maker
  const terms = { long, short, resolver, reference, quantity, entry, ...schedule }
  const { authority, vault } = vaultAccounts(program, position)
  const tx = new Transaction({ feePayer: maker, blockhash: latest.blockhash, lastValidBlockHeight: latest.lastValidBlockHeight })
    .add(
      SystemProgram.createAccount({ fromPubkey: maker, newAccountPubkey: position, programId: program,
        lamports: Number(positionRent), space: POSITION_LEN }),
      createAssociatedTokenAccountIdempotentInstruction(maker, vault, authority, COLLATERAL),
      openInstruction(program, position, terms),
    )
  return { tx, terms, vault }
}

function buildOpen(input) {
  const position = Keypair.generate()
  const { tx, terms, vault } = createOpenTransaction({ ...input, position: position.publicKey })
  // Give the browser no non-trader signatures. Keep an inert, position-only
  // signed copy in the store so restarts do not require keeping the key.
  const transactionBase64 = partialBase64(tx)
  tx.partialSign(position)
  return {
    transactionBase64,
    positionAddress: position.publicKey.toBase58(),
    positionSignedBase64: partialBase64(tx),
    // Kept so a wallet that adds a compute-budget instruction while signing
    // can still be filled: the position slot has to be re-signed over the
    // wallet's message. The key only authorises account creation.
    positionSecretKey: Array.from(position.secretKey),
    message: tx.compileMessage(),
    expectedPosition: Object.fromEntries(Object.entries({ ...terms, vault }).map(([key, value]) => [key, String(value)])),
  }
}

function buildClose({ program, maker, position, long, short, price, expiresAt, latest }) {
  const tx = new Transaction({ feePayer: maker, blockhash: latest.blockhash, lastValidBlockHeight: latest.lastValidBlockHeight })
    .add(closeInstruction(program, position, long, short, price, expiresAt))
  // Close and pay both sides atomically. A wallet may have removed its ATA
  // since opening, so let the maker recreate either destination if needed.
  for (const wallet of [long, short]) {
    tx.add(createAssociatedTokenAccountIdempotentInstruction(maker, getAssociatedTokenAddressSync(COLLATERAL, wallet), wallet, COLLATERAL),
      claimInstruction(program, position, wallet))
  }
  return { transactionBase64: partialBase64(tx), message: tx.compileMessage() }
}

function verifiedTraderTransaction(record, signedTransactionBase64) {
  const closing = record.kind === 'close'
  const stored = deserialize(closing ? record.quote.transactionBase64 : record.positionSignedBase64)
  let supplied, message
  try {
    if (typeof signedTransactionBase64 !== 'string' || signedTransactionBase64.length > 4 * Math.ceil(PACKET_DATA_SIZE / 3)) {
      throw new Error()
    }
    const bytes = Buffer.from(signedTransactionBase64, 'base64')
    if (bytes.length > PACKET_DATA_SIZE || bytes.toString('base64') !== signedTransactionBase64) throw new Error()
    supplied = Transaction.from(bytes)
    message = supplied.serializeMessage()
  } catch {
    throw new DeadlineError(400, 'INVALID_REQUEST', 'Expected a base64-encoded legacy transaction')
  }
  const trader = new PublicKey(record.quote.trader)
  const signature = supplied.signatures.find(item => item.publicKey.equals(trader))?.signature
  const invalidSignature = () => new DeadlineError(403, 'INVALID_TRADER_SIGNATURE', 'The quoted trader must sign the transaction')
  if (stored.serializeMessage().equals(message)) {
    if (!signature) throw invalidSignature()
    stored.addSignature(trader, signature)
    if (!stored.verifySignatures(false)) throw invalidSignature()
    return stored
  }
  // A wallet may append a compute-budget instruction (priority fee or CU
  // limit) while signing. Everything the trader approved must be unchanged.
  const sameTerms = stored.feePayer?.equals(supplied.feePayer ?? PublicKey.default)
    && stored.recentBlockhash === supplied.recentBlockhash
    && sameEscrowInstructions(stored, supplied)
  if (!sameTerms) {
    throw new DeadlineError(409, 'QUOTE_MISMATCH', 'The signed message differs from the quoted transaction')
  }
  if (!signature || !supplied.verifySignatures(false)) throw invalidSignature()
  if (closing) {
    const budgetUsesAccounts = supplied.instructions.some(instruction =>
      instruction.programId.toBase58() === COMPUTE_BUDGET_PROGRAM && instruction.keys.length > 0)
    if (budgetUsesAccounts) throw new DeadlineError(409, 'QUOTE_MISMATCH', 'Extra compute-budget instructions cannot use accounts')
    return supplied
  }
  if (!Array.isArray(record.positionSecretKey)) {
    throw new DeadlineError(409, 'QUOTE_MISMATCH', 'This quote cannot carry an extra fee instruction. Request a fresh one')
  }
  supplied.partialSign(Keypair.fromSecretKey(Uint8Array.from(record.positionSecretKey)))
  return supplied
}

function signFill(tx, maker) {
  tx.partialSign(maker)
  return {
    signedBase64: tx.serialize().toString('base64'),
    transactionSignature: utils.bytes.bs58.encode(tx.signature),
  }
}

function matchesPosition(account, program, expected) {
  try {
    if (!account?.owner.equals(program)) return false
    const position = decodePosition(Buffer.from(account.data))
    return ['open', 'settled', 'refunded', 'closed'].includes(position.status)
      && Object.entries(expected).every(([key, value]) => String(position[key]) === value)
  } catch {
    return false
  }
}

module.exports = { createOpenTransaction, buildOpen, buildClose, verifiedTraderTransaction, signFill, matchesPosition }
