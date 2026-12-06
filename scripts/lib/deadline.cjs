const { createHash } = require('node:crypto')
const { TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } = require('@solana/spl-token')
const { PublicKey, TransactionInstruction } = require('@solana/web3.js')

const COLLATERAL = new PublicKey('3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ')
const PREDICT_PROGRAM = new PublicKey('GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y')
const FED_POOL = new PublicKey('4agFD9gMMkMZQxnJQZY5LSf5wyzgQgisG3Eanj1J4Qeq')
const POSITION_LEN = 252
const ONE_USDC = 1_000_000n
const MAX_GAP_SECONDS = 40
const MIN_RESERVE_MICROS = 5_000_000

function vaultAccounts(program, position) {
  const [authority, bump] = PublicKey.findProgramAddressSync([Buffer.from('vault'), position.toBuffer()], program)
  return { authority, bump, vault: getAssociatedTokenAddressSync(COLLATERAL, authority, true) }
}

const meta = (pubkey, isSigner = false, isWritable = false) => ({ pubkey, isSigner, isWritable })

function openInstruction(program, position, terms) {
  const { authority, bump, vault } = vaultAccounts(program, position)
  const { long, short, resolver, reference, quantity, entry, cutoff, start, end, refundAfter } = terms
  const data = Buffer.alloc(82)
  data[1] = bump
  data.writeBigUInt64LE(quantity, 2)
  data.writeBigUInt64LE(entry, 10)
  for (const [index, time] of [cutoff, start, end, refundAfter].entries()) {
    data.writeBigInt64LE(BigInt(time), 18 + 8 * index)
  }
  resolver.toBuffer().copy(data, 50)
  return new TransactionInstruction({
    programId: program,
    data,
    keys: [meta(position, true, true), meta(long, true), meta(short, true), meta(reference), meta(COLLATERAL),
      meta(vault, false, true), meta(authority), meta(getAssociatedTokenAddressSync(COLLATERAL, long), false, true),
      meta(getAssociatedTokenAddressSync(COLLATERAL, short), false, true), meta(TOKEN_PROGRAM_ID)],
  })
}

function settleInstruction(program, position, resolver, price, hash) {
  if (hash.length !== 32) throw new Error('The observations hash must be 32 bytes')
  const data = Buffer.alloc(41)
  data[0] = 1
  data.writeBigUInt64LE(price, 1)
  hash.copy(data, 9)
  return new TransactionInstruction({
    programId: program, keys: [meta(position, false, true), meta(resolver, true)], data,
  })
}

function refundInstruction(program, position) {
  return new TransactionInstruction({ programId: program, keys: [meta(position, false, true)], data: Buffer.from([2]) })
}

/**
 * An early close ends an open position at an agreed mark before the observation
 * window ends. Both participants sign, so neither can force a price on the
 * other; the escrow keeps paying out through `claim`.
 */
function closeInstruction(program, position, long, short, price, expiresAt) {
  if (typeof price !== 'bigint' || price < 0n || price > ONE_USDC) throw new Error('Expected a close price between 0 and 1 mUSDC')
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= 0) throw new Error('Expected a close expiry in Unix seconds')
  const data = Buffer.alloc(17)
  data[0] = 4
  data.writeBigUInt64LE(price, 1)
  data.writeBigInt64LE(BigInt(expiresAt), 9)
  return new TransactionInstruction({
    programId: program,
    data,
    keys: [meta(position, false, true), meta(long, true), meta(short, true)],
  })
}

function claimInstruction(program, position, trader) {
  const { authority, vault } = vaultAccounts(program, position)
  return new TransactionInstruction({
    programId: program,
    data: Buffer.from([3]),
    keys: [meta(position, false, true), meta(trader, true), meta(COLLATERAL), meta(vault, false, true),
      meta(authority), meta(getAssociatedTokenAddressSync(COLLATERAL, trader), false, true), meta(TOKEN_PROGRAM_ID)],
  })
}

function decodePosition(data) {
  if (data.length !== POSITION_LEN || data[0] !== 1) throw new Error('Invalid Closemark position account')
  const address = offset => new PublicKey(data.subarray(offset, offset + 32))
  return {
    status: ['uninitialized', 'open', 'settled', 'refunded', 'closed'][data[1]],
    claims: data[2], long: address(4), short: address(36), resolver: address(68),
    reference: address(100), vault: address(132), quantity: data.readBigUInt64LE(164), entry: data.readBigUInt64LE(172),
    cutoff: Number(data.readBigInt64LE(180)), start: Number(data.readBigInt64LE(188)),
    end: Number(data.readBigInt64LE(196)), refundAfter: Number(data.readBigInt64LE(204)),
    settlement: data.readBigUInt64LE(212), observationsHash: data.subarray(220, 252),
  }
}

function calculateTwap(samples, start, end, { minimumReserveMicros = MIN_RESERVE_MICROS } = {}) {
  const ordered = []
  for (const sample of samples) {
    const previous = ordered.at(-1)
    if (!Number.isSafeInteger(sample.slot) || !Number.isSafeInteger(sample.time)
        || (previous && (sample.slot <= previous.slot || sample.time < previous.time))) {
      throw new Error('Observations must have increasing confirmed slots and nondecreasing timestamps')
    }
    if (previous?.time === sample.time) ordered.pop()
    ordered.push(sample)
  }

  let cursor = start
  let weighted = 0n
  let count = 0
  for (const [index, sample] of ordered.entries()) {
    const until = Math.min(end, ordered[index + 1]?.time ?? end)
    if (until <= cursor) continue
    if (sample.time > cursor || until - sample.time > MAX_GAP_SECONDS) {
      throw new Error('Confirmed observations do not cover the settlement window')
    }
    if (!Number.isFinite(sample.minReserve) || sample.minReserve < minimumReserveMicros
        || !Number.isSafeInteger(sample.yesMicros) || sample.yesMicros < 0 || sample.yesMicros > Number(ONE_USDC)) {
      throw new Error('The PREDICT pool was closed or below the published liquidity minimum')
    }
    weighted += BigInt(sample.yesMicros) * BigInt(until - cursor)
    cursor = until
    count++
  }
  if (cursor !== end || count < 2) throw new Error('At least two confirmed observations must contribute to the settlement price')
  return weighted / BigInt(end - start)
}

function hashObservations(report) {
  return createHash('sha256').update(JSON.stringify(report)).digest()
}

module.exports = {
  COLLATERAL, PREDICT_PROGRAM, FED_POOL, POSITION_LEN, ONE_USDC, MAX_GAP_SECONDS, MIN_RESERVE_MICROS,
  vaultAccounts, openInstruction, settleInstruction, refundInstruction, claimInstruction, closeInstruction, decodePosition,
  calculateTwap, hashObservations,
}
