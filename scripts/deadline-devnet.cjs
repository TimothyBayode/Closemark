const { readFile, rename, writeFile } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { parseArgs } = require('node:util')
const { createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync } = require('@solana/spl-token')
const { Keypair, PublicKey, SystemProgram, Transaction } = require('@solana/web3.js')
const {
  COLLATERAL, FED_POOL, POSITION_LEN, ONE_USDC, MAX_GAP_SECONDS, MIN_RESERVE_MICROS,
  vaultAccounts, openInstruction, settleInstruction, refundInstruction, claimInstruction, decodePosition,
  calculateTwap, hashObservations,
} = require('./lib/deadline.cjs')
const { COMMITMENT, connectDevnet, loadKeypair, predictClient, readPredictMarket, formatAmount, explorer,
  readReceipt, tokenBalances } = require('./lib/devnet.cjs')

const SAMPLE_INTERVAL = 15_000
const REFUND_GRACE = 90
const iso = seconds => new Date(seconds * 1000).toISOString()
const ata = owner => getAssociatedTokenAddressSync(COLLATERAL, owner)

async function send(connection, label, payer, instructions, signers = []) {
  const latest = await connection.getLatestBlockhash(COMMITMENT)
  const transaction = new Transaction({ feePayer: payer.publicKey, ...latest }).add(...instructions)
  transaction.sign(payer, ...signers)
  const signature = await connection.sendRawTransaction(transaction.serialize(), { preflightCommitment: COMMITMENT })
  console.log(`${label}: ${explorer('tx', signature)}`)
  const result = await connection.confirmTransaction({ signature, ...latest }, COMMITMENT)
  if (result.value.err) throw new Error(`${label} failed: ${JSON.stringify(result.value.err)}`)
  return signature
}

async function readPosition(connection, program, address) {
  const info = await connection.getAccountInfo(address, COMMITMENT)
  if (!info?.owner.equals(program)) throw new Error('No Closemark position at that address')
  return decodePosition(info.data)
}

async function openPosition(connection, client, program, reference, long, short, quantity, windowSeconds) {
  const sample = await readPredictMarket(client, reference)
  const cutoff = sample.time + 45
  const start = cutoff + 5
  const end = start + windowSeconds
  if (!sample.open || sample.end <= end || sample.minReserve < MIN_RESERVE_MICROS) {
    throw new Error('Choose an open PREDICT pool with sufficient liquidity through the observation window')
  }

  const position = Keypair.generate()
  const { authority, vault } = vaultAccounts(program, position.publicKey)
  const terms = {
    long: long.publicKey, short: short.publicKey, resolver: long.publicKey, reference, quantity,
    entry: BigInt(Math.round(sample.price * Number(ONE_USDC))), cutoff, start, end, refundAfter: end + REFUND_GRACE,
  }
  const rent = await connection.getMinimumBalanceForRentExemption(POSITION_LEN, COMMITMENT)
  console.log(`Position: ${position.publicKey} (use --position ${position.publicKey} to resume)`)
  console.log(`Cutoff ${iso(cutoff)} · observation ${iso(start)} to ${iso(end)} · refund after ${iso(terms.refundAfter)}`)
  console.log(`Match: ${quantity} contracts at ${formatAmount(terms.entry)} mUSDC per contract`)
  await send(connection, 'Match', long, [
    SystemProgram.createAccount({ fromPubkey: long.publicKey, newAccountPubkey: position.publicKey, lamports: rent,
      space: POSITION_LEN, programId: program }),
    createAssociatedTokenAccountIdempotentInstruction(long.publicKey, vault, authority, COLLATERAL),
    openInstruction(program, position.publicKey, terms),
  ], [short, position])
  return position.publicKey
}

async function collectReport(client, address, state) {
  const path = join(tmpdir(), `closemark-observations-${address}.json`)
  const header = {
    position: address.toBase58(), reference: state.reference.toBase58(), start: state.start, end: state.end,
    maxGapSeconds: MAX_GAP_SECONDS, minimumReserveMicros: MIN_RESERVE_MICROS,
  }
  const previous = await readFile(path, 'utf8').then(JSON.parse).catch(error => {
    if (error.code !== 'ENOENT') throw error
    return { ...header, samples: [] }
  })
  const { samples, ...savedHeader } = previous
  if (JSON.stringify(savedHeader) !== JSON.stringify(header) || !Array.isArray(samples)) {
    throw new Error(`Observation file does not match this contract: ${path}`)
  }
  console.log(`Confirmed PREDICT observations: ${path}`)

  let snapshot
  do {
    try {
      snapshot = await readPredictMarket(client, state.reference)
    } catch (error) {
      if (Date.now() >= state.refundAfter * 1000) throw error
      console.error(`PREDICT observation unavailable: ${error.message}`)
      await delay(SAMPLE_INTERVAL)
      continue
    }
    if (snapshot.slot > (samples.at(-1)?.slot ?? 0)) {
      samples.push({ slot: snapshot.slot, time: snapshot.time, minReserve: snapshot.minReserve,
        yesMicros: snapshot.open ? Math.round(snapshot.price * Number(ONE_USDC)) : null })
      await writeFile(`${path}.tmp`, JSON.stringify(previous), { mode: 0o600 })
      await rename(`${path}.tmp`, path)
      console.log(`${iso(snapshot.time)} · slot ${snapshot.slot} · YES ${snapshot.open ? `${(snapshot.price * 100).toFixed(4)}¢` : 'closed'}`)
    }
    if (snapshot.time < state.end) await delay(SAMPLE_INTERVAL)
  } while (!snapshot || snapshot.time < state.end)

  return { report: previous, now: snapshot.time }
}

async function closePosition(connection, client, program, address, state, long) {
  const time = await connection.getBlockTime(await connection.getSlot(COMMITMENT))
  if (time >= state.refundAfter) {
    await send(connection, 'Refund', long, [refundInstruction(program, address)])
    return
  }
  const { report, now } = await collectReport(client, address, state)
  if (now >= state.refundAfter) {
    await send(connection, 'Refund', long, [refundInstruction(program, address)])
    return
  }

  let price
  try {
    price = calculateTwap(report.samples, state.start, state.end)
  } catch (error) {
    throw new Error(`${error.message}. Resume with --position ${address} after ${iso(state.refundAfter)} to refund.`)
  }
  const hash = hashObservations(report)
  const proof = join(tmpdir(), `closemark-${address}-${hash.toString('hex')}.json`)
  await writeFile(proof, JSON.stringify(report), { mode: 0o600 })
  console.log(`Settlement evidence: ${proof}`)
  console.log(`Settlement: ${formatAmount(price)} mUSDC per YES contract · SHA-256 ${hash.toString('hex')}`)
  await send(connection, 'Settlement', long, [settleInstruction(program, address, long.publicKey, price, hash)])
}

async function claimPayouts(connection, program, address, state, long, short) {
  const price = state.status === 'settled' ? state.settlement : state.entry
  const sides = [
    { signer: long, name: 'Long', amount: state.quantity * price, bit: 1 },
    { signer: short, name: 'Short', amount: state.quantity * (ONE_USDC - price), bit: 2 },
  ]
  for (const { signer, name, amount, bit } of sides) {
    if (state.claims & bit) continue
    const account = ata(signer.publicKey)
    const signature = await send(connection, `${name} claim`, long, [
      createAssociatedTokenAccountIdempotentInstruction(long.publicKey, account, signer.publicKey, COLLATERAL),
      claimInstruction(program, address, signer.publicKey),
    ], signer === long ? [] : [signer])
    const receipt = await readReceipt(connection, signature)
    const { before, after } = tokenBalances(receipt, COLLATERAL, signer.publicKey, true)
    if (after - before !== amount) {
      throw new Error(`${name} token balance did not increase by the expected ${formatAmount(amount)} mUSDC`)
    }
    console.log(`${name} received ${formatAmount(amount)} mUSDC (balance verified)`)
  }
  const confirmed = await readPosition(connection, program, address)
  if (confirmed.claims !== 3) throw new Error('The round did not confirm both claims')
  console.log(`Completed ${confirmed.status} position: ${explorer('address', address)}`)
}

async function main() {
  const { values: options } = parseArgs({ options: {
    program: { type: 'string' }, 'long-keypair': { type: 'string' }, 'short-keypair': { type: 'string' },
    market: { type: 'string' }, position: { type: 'string' },
    contracts: { type: 'string', default: '100' }, 'window-seconds': { type: 'string', default: '300' },
    help: { type: 'boolean' },
  } })
  const usage = 'npm run deadline:devnet -- --program <address> --long-keypair <path> --short-keypair <path> [--market <address>] [--contracts <integer>] [--window-seconds <45..3600>] [--position <address>]'
  if (options.help) return console.log(usage)
  if (!options.program || !options['long-keypair'] || !options['short-keypair']) throw new Error(usage)
  const windowSeconds = Number(options['window-seconds'])
  const quantity = BigInt(options.contracts)
  if (!Number.isInteger(windowSeconds) || windowSeconds < 45 || windowSeconds > 3600) throw new Error('Use a 45–3600 second window')
  if (quantity <= 0n || quantity * ONE_USDC > (1n << 64n) - 1n) throw new Error('Invalid contract quantity')

  const [connection, long, short] = await Promise.all([
    connectDevnet(), loadKeypair(options['long-keypair']), loadKeypair(options['short-keypair']),
  ])
  if (long.publicKey.equals(short.publicKey)) throw new Error('Use two distinct devnet wallets')
  const program = new PublicKey(options.program)
  if (!(await connection.getAccountInfo(program, COMMITMENT))?.executable) throw new Error('The program is not deployed on devnet')
  const client = predictClient(connection, long)
  const reference = options.market ? new PublicKey(options.market) : FED_POOL
  const address = options.position ? new PublicKey(options.position)
    : await openPosition(connection, client, program, reference, long, short, quantity, windowSeconds)
  let state = await readPosition(connection, program, address)
  if (!state.long.equals(long.publicKey) || !state.short.equals(short.publicKey) || !state.resolver.equals(long.publicKey)) {
    throw new Error('The supplied wallets do not match the position')
  }
  if (state.status === 'open') {
    await closePosition(connection, client, program, address, state, long)
    state = await readPosition(connection, program, address)
  }
  await claimPayouts(connection, program, address, state, long, short)
}

main().catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
