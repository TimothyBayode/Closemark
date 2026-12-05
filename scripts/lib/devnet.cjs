const { readFile } = require('node:fs/promises')
const { setTimeout: delay } = require('node:timers/promises')
const { AnchorProvider, Wallet } = require('@anchor-lang/core')
const { PmAmmClient } = require('@pm-amm/sdk')
const { i80f48ToNumber, priceFromReserves } = require('@pm-amm/sdk/math')
const { getAssociatedTokenAddressSync } = require('@solana/spl-token')
const { Connection, Keypair, PublicKey } = require('@solana/web3.js')
const { COLLATERAL, PREDICT_PROGRAM } = require('./deadline.cjs')

const COMMITMENT = 'confirmed'
const GENESIS = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG'

async function assertDevnet(connection) {
  if (await connection.getGenesisHash() !== GENESIS) throw new Error('The RPC is not a Solana devnet endpoint')
  return connection
}

function connectDevnet() {
  return assertDevnet(new Connection(process.env.CLOSEMARK_DEVNET_RPC_URL ?? 'https://api.devnet.solana.com', COMMITMENT))
}

async function loadKeypair(path) {
  const bytes = JSON.parse(await readFile(path, 'utf8'))
  if (!Array.isArray(bytes) || bytes.length !== 64 || !bytes.every(byte => Number.isInteger(byte) && byte >= 0 && byte <= 255)) {
    throw new Error('Expected a Solana devnet keypair JSON file')
  }
  return Keypair.fromSecretKey(Uint8Array.from(bytes))
}

function predictClientWithWallet(connection, wallet) {
  const provider = new AnchorProvider(connection, wallet, { commitment: COMMITMENT })
  return PmAmmClient.fromProvider(provider, PREDICT_PROGRAM, COLLATERAL)
}

function predictClient(connection, signer) {
  return predictClientWithWallet(connection, new Wallet(signer))
}

function predictReader(connection) {
  const cannotSign = async () => { throw new Error('The PREDICT reader cannot sign transactions') }
  return predictClientWithWallet(connection, {
    publicKey: PublicKey.default, signTransaction: cannotSign, signAllTransactions: cannotSign,
  })
}

async function readPredictMarket(client, address, { minContextSlot } = {}) {
  const { context, value } = await client.connection.getAccountInfoAndContext(address, { commitment: COMMITMENT, minContextSlot })
  if (!value?.owner.equals(PREDICT_PROGRAM)) throw new Error('No PREDICT market was found at that address')
  if (minContextSlot != null && context.slot < minContextSlot) throw new Error('The PREDICT sample is older than the requested slot')
  const market = client.program.coder.accounts.decode('market', value.data)
  if (!market.collateralMint.equals(COLLATERAL)) throw new Error('The market does not use devnet mUSDC')

  const time = await client.connection.getBlockTime(context.slot)
  if (time == null) throw new Error(`No block timestamp was available for confirmed slot ${context.slot}`)
  const end = market.endTs.toNumber()
  const lastAccrual = market.lastAccrualTs.toNumber()
  const now = Math.max(time, lastAccrual)
  const lZero = i80f48ToNumber(market.lZero)
  const open = !market.resolved && now >= market.startTs.toNumber() && now < end && lZero > 0
  if (!open) return { slot: context.slot, time, end, open, minReserve: 0, price: null }

  // Both reserves and effective liquidity are accrued to the same timestamp.
  const liquidity = lZero * Math.sqrt(end - now)
  const scale = Math.sqrt((end - now) / (end - lastAccrual))
  const yes = i80f48ToNumber(market.reserveYes) * scale
  const no = i80f48ToNumber(market.reserveNo) * scale
  return { slot: context.slot, time, end, open, yes, no, liquidity, minReserve: Math.floor(Math.min(yes, no)),
    price: priceFromReserves(yes, no, liquidity) }
}

function formatAmount(amount) {
  const fraction = String(amount % 1_000_000n).padStart(6, '0').replace(/0+$/, '')
  return [String(amount / 1_000_000n), fraction].filter(Boolean).join('.')
}

function explorer(kind, address) {
  return `https://explorer.solana.com/${kind}/${address}?cluster=devnet`
}

async function readReceipt(connection, signature, { commitment = COMMITMENT } = {}) {
  // A confirmed signature can be visible before the RPC serves the transaction details.
  for (let attempt = 0; attempt < 5; attempt++) {
    if (attempt > 0) await delay(1000)
    const receipt = await connection.getParsedTransaction(signature, {
      commitment,
      maxSupportedTransactionVersion: 0,
    })
    if (!receipt?.meta) continue
    if (receipt.meta.err) throw new Error(`Transaction failed on devnet: ${JSON.stringify(receipt.meta.err)}`)
    return receipt
  }
  throw new Error('Could not read the transaction receipt yet. Check the explorer link before submitting again.')
}

function tokenBalances(receipt, mint, owner, allowNewAccount = false) {
  return tokenBalancesAt(receipt, mint, getAssociatedTokenAddressSync(mint, owner), allowNewAccount)
}

function tokenBalancesAt(receipt, mint, address, allowNewAccount = false) {
  const index = receipt.transaction.message.accountKeys.findIndex(key => key.pubkey.equals(address))
  const matches = balance => balance.accountIndex === index && balance.mint === mint.toBase58()
  const before = receipt.meta.preTokenBalances?.find(matches)
  const after = receipt.meta.postTokenBalances?.find(matches)
  if (!after || (!before && !allowNewAccount)) throw new Error(`Token balance missing from transaction receipt: ${address}`)
  return { before: BigInt(before?.uiTokenAmount.amount ?? '0'), after: BigInt(after.uiTokenAmount.amount) }
}

module.exports = {
  COMMITMENT, assertDevnet, connectDevnet, loadKeypair, predictClient, predictReader, readPredictMarket, formatAmount, explorer,
  readReceipt, tokenBalances, tokenBalancesAt,
}
