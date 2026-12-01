const { mkdtemp, writeFile } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { parseArgs } = require('node:util')
const { estimateSwapOutput } = require('@pm-amm/sdk/math')
const { getAssociatedTokenAddressSync, unpackAccount } = require('@solana/spl-token')
const { Keypair, PublicKey } = require('@solana/web3.js')
const { COLLATERAL: COLLATERAL_MINT, FED_POOL, ONE_USDC: TOKEN_SCALE } = require('./lib/deadline.cjs')
const { COMMITMENT, connectDevnet, loadKeypair, predictClient, readPredictMarket, formatAmount, explorer,
  readReceipt, tokenBalances } = require('./lib/devnet.cjs')

const FAUCET = 'https://pm-amm-devnet.vercel.app/api/faucet'
const BASIS_POINTS = 10_000n
const SWAP_FEE_BPS = 200n
const SLIPPAGE_BPS = 100n

function parseAmount(value) {
  const parts = /^(\d+)(?:\.(\d{1,6}))?$/.exec(value)
  if (!parts) throw new Error('--amount must be a test-USDC amount with at most six decimal places')

  const amount = BigInt(parts[1]) * TOKEN_SCALE + BigInt((parts[2] ?? '').padEnd(6, '0'))
  if (amount === 0n || amount > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error('--amount must be positive and within the SDK’s supported integer range')
  }
  return amount
}

async function saveTemporaryKeypair(signer) {
  const directory = await mkdtemp(join(tmpdir(), 'closemark-devnet-'))
  const path = join(directory, 'wallet.json')
  await writeFile(path, JSON.stringify(Array.from(signer.secretKey)), { mode: 0o600, flag: 'wx' })
  return path
}

async function readBuyQuote(client, marketAddress, amount) {
  const market = await readPredictMarket(client, marketAddress)
  if (!market.open) throw new Error('This market is closed or unseeded; choose an open pool with --market')
  const fee = amount * SWAP_FEE_BPS / BASIS_POINTS
  const netInput = Number(amount - fee)
  if (market.no + netInput > 6 * market.liquidity) {
    throw new Error('This order exceeds the SDK quote range for the pool’s liquidity; try a smaller --amount')
  }

  const { output } = estimateSwapOutput(market.yes, market.no, market.liquidity, netInput, 'yes')
  const shares = Math.floor(output)
  if (!Number.isSafeInteger(shares) || shares < 2) throw new Error('This order has no usable YES quote at the current price')

  return {
    referencePrice: market.price,
    shares: BigInt(shares),
    minimum: BigInt(shares) * (BASIS_POINTS - SLIPPAGE_BPS) / BASIS_POINTS,
    fee,
  }
}

async function fundBurner(connection, publicKey) {
  const response = await fetch(FAUCET, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ wallet: publicKey.toBase58(), role: 'player' }),
    signal: AbortSignal.timeout(30_000),
  })
  const result = await response.json().catch(() => null)
  if (!response.ok || typeof result?.signature !== 'string') {
    throw new Error(`PREDICT faucet could not fund the wallet (${result?.error ?? response.status}). You can use --keypair with a funded devnet wallet.`)
  }

  console.log(`Faucet: ${explorer('tx', result.signature)}`)
  const confirmation = await connection.confirmTransaction(result.signature, COMMITMENT)
  if (confirmation.value.err) throw new Error('The faucet transaction failed on devnet')
  return confirmation.context.slot
}

async function checkFunds(connection, owner, amount, minContextSlot) {
  const collateral = getAssociatedTokenAddressSync(COLLATERAL_MINT, owner)
  const [wallet, tokenAccount] = await connection.getMultipleAccountsInfo([owner, collateral], {
    commitment: COMMITMENT,
    minContextSlot,
  })
  if (!wallet?.lamports) {
    throw new Error('The wallet needs devnet SOL for fees and token account rent. Fund its address via https://faucet.solana.com, then rerun with --keypair and the path above.')
  }
  const balance = tokenAccount ? unpackAccount(collateral, tokenAccount).amount : 0n
  if (balance < amount) throw new Error(`The wallet only has ${formatAmount(balance)} mUSDC; reduce --amount or fund it`)
}

async function main() {
  const { values: options } = parseArgs({
    options: {
      market: { type: 'string', default: FED_POOL.toBase58() },
      amount: { type: 'string', default: '5' },
      swap: { type: 'boolean' },
      keypair: { type: 'string' },
      help: { type: 'boolean' },
    },
  })
  if (options.help) {
    console.log(`Usage: npm run predict:devnet -- [--market <address>] [--amount <mUSDC>] [--swap] [--keypair <path>]
Quotes a YES purchase on Solana devnet (defaults: the Fed rate-cut pool and 5 mUSDC).
Pass --swap to fund a temporary wallet and submit one swap. The command prints its keypair path so it can be reused with --keypair.
CLOSEMARK_DEVNET_RPC_URL optionally selects a devnet RPC.`)
    return
  }

  const amount = parseAmount(options.amount)
  const marketAddress = new PublicKey(options.market)
  const connection = await connectDevnet()

  const existingKeypair = options.swap ? options.keypair : undefined
  const signer = existingKeypair ? await loadKeypair(existingKeypair) : Keypair.generate()
  const client = predictClient(connection, signer)
  let quote = await readBuyQuote(client, marketAddress, amount)
  console.log(`PREDICT market: ${explorer('address', marketAddress)}`)

  if (options.swap) {
    console.log(`Devnet wallet: ${signer.publicKey.toBase58()}`)
    const keypairPath = existingKeypair ?? await saveTemporaryKeypair(signer)
    console.log(`Devnet keypair file: ${keypairPath}`)
    const fundedSlot = existingKeypair ? undefined : await fundBurner(connection, signer.publicKey)
    await checkFunds(connection, signer.publicKey, amount, fundedSlot)
    quote = await readBuyQuote(client, marketAddress, amount)
  }

  console.log(`YES reference: ${(quote.referencePrice * 100).toFixed(2)}¢`)
  console.log(`Quote: ${formatAmount(amount)} mUSDC → ${formatAmount(quote.shares)} YES (fee: ${formatAmount(quote.fee)} mUSDC)`)
  console.log(`Minimum output at 1% slippage tolerance: ${formatAmount(quote.minimum)} YES`)
  if (!options.swap) return

  const signature = await client.send.swap(marketAddress, 'usdcToYes', Number(amount), Number(quote.minimum))
  console.log(`Swap: ${explorer('tx', signature)}`)
  const receipt = await readReceipt(connection, signature)
  const yes = tokenBalances(receipt, client.yesMint(marketAddress), signer.publicKey, true)
  const collateral = tokenBalances(receipt, COLLATERAL_MINT, signer.publicKey)
  const received = yes.after - yes.before
  if (collateral.before - collateral.after !== amount || received < quote.minimum) {
    throw new Error('The confirmed wallet balance changes do not match the swap limits; inspect the receipt above')
  }

  console.log(`Confirmed at slot ${receipt.slot}: received ${formatAmount(received)} YES`)
  console.log(`YES balance: ${formatAmount(yes.before)} → ${formatAmount(yes.after)}`)
  console.log(`mUSDC balance: ${formatAmount(collateral.before)} → ${formatAmount(collateral.after)}`)
}

main().catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
