const { utils } = require('@anchor-lang/core')
const { createAssociatedTokenAccountIdempotentInstruction } = require('@solana/spl-token')
const { Keypair, PACKET_DATA_SIZE, PublicKey, SystemProgram, Transaction } = require('@solana/web3.js')
const { COLLATERAL, POSITION_LEN, decodePosition, openInstruction, vaultAccounts } = require('../../scripts/lib/deadline.cjs')
const { DeadlineError } = require('./errors.cjs')

const partialBase64 = tx => tx.serialize({ requireAllSignatures: false }).toString('base64')
const deserialize = text => Transaction.from(Buffer.from(text, 'base64'))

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
    message: tx.compileMessage(),
    expectedPosition: Object.fromEntries(Object.entries({ ...terms, vault }).map(([key, value]) => [key, String(value)])),
  }
}

function verifiedTraderTransaction(record, signedTransactionBase64) {
  const stored = deserialize(record.positionSignedBase64)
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
  if (!stored.serializeMessage().equals(message)) {
    throw new DeadlineError(409, 'QUOTE_MISMATCH', 'The signed message differs from the quoted transaction')
  }
  const trader = new PublicKey(record.quote.trader)
  const signature = supplied.signatures.find(item => item.publicKey.equals(trader))?.signature
  if (signature) stored.addSignature(trader, signature)
  if (!signature || !stored.verifySignatures(false)) {
    throw new DeadlineError(403, 'INVALID_TRADER_SIGNATURE', 'The quoted trader must sign the transaction')
  }
  return stored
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
    return ['open', 'settled', 'refunded'].includes(position.status)
      && Object.entries(expected).every(([key, value]) => String(position[key]) === value)
  } catch {
    return false
  }
}

module.exports = { createOpenTransaction, buildOpen, verifiedTraderTransaction, signFill, matchesPosition }
