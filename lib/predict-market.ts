import { AnchorProvider } from '@anchor-lang/core'
import { PmAmmClient, SWAP_FEE_BPS, type MarketAccount, type SwapDirection } from '@pm-amm/sdk'
import { capitalPhi, estimateSwapOutput, i80f48ToNumber, phi, priceFromReserves } from '@pm-amm/sdk/math'
import { getAssociatedTokenAddressSync, unpackAccount } from '@solana/spl-token'
import { Connection, PublicKey, SystemProgram, type AccountInfo } from '@solana/web3.js'

const DEVNET_GENESIS = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG'
const PROGRAM = new PublicKey('GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y')
const COLLATERAL = new PublicKey('3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ')
const COMMITMENT = 'confirmed'
const BASIS_POINTS = 10_000n
const SLIPPAGE_BPS = 100n

export const TOKEN_SCALE = 1_000_000n
export const QUOTE_LIFETIME_MS = 45_000
export type Outcome = 'yes' | 'no'
export type OrderAction = 'buy' | 'sell'
export type PredictWallet = ConstructorParameters<typeof AnchorProvider>[1]

export interface PredictMarket {
  address: string
  slot: number
  observedAt: number
  checkedAt: number
  closesAt: number
  status: 'scheduled' | 'open' | 'closed' | 'resolved'
  winner: Outcome | null
  yesPrice: number | null
  reserves: Record<Outcome, number>
  liquidity: number
  mints: Record<Outcome, PublicKey>
}

export interface SpotBalances {
  sol: number
  musdc: bigint
  yes: bigint
  no: bigint
}

/** Base units for each outcome; null means the account could not be read. */
export type SpotHoldings = Record<Outcome, bigint | null>

export interface SpotQuote {
  marketAddress: string
  action: OrderAction
  side: Outcome
  direction: SwapDirection
  amount: bigint
  output: bigint
  fee: bigint
  minimum: bigint
}

export class DevnetRateLimitError extends Error {
  constructor() {
    super('Solana devnet is rate-limiting requests. Wait a moment and try again.')
  }
}

let nextRpcRequestAt = 0
const connection = new Connection(import.meta.env.VITE_SOLANA_RPC_URL || 'https://api.devnet.solana.com', {
  commitment: COMMITMENT,
  disableRetryOnRateLimit: true,
  async fetch(input, options) {
    if (Date.now() < nextRpcRequestAt) throw new DevnetRateLimitError()
    const response = await fetch(input, options)
    if (response.status === 429) {
      // A cooldown shared by market, balance and swap requests prevents a
      // busy public RPC from getting separate retry bursts from each caller.
      const now = Date.now()
      const retryAfter = response.headers.get('retry-after') ?? ''
      const delay = /^\d+$/.test(retryAfter) ? Number(retryAfter) * 1000 : Date.parse(retryAfter) - now
      nextRpcRequestAt = Math.max(nextRpcRequestAt, now + (Number.isFinite(delay) && delay > 0 ? delay : 10_000))
      throw new DevnetRateLimitError()
    }
    return response
  },
})
let verifiedCluster: Promise<void> | undefined

function verifyDevnet() {
  verifiedCluster ??= connection.getGenesisHash().then(hash => {
    if (hash !== DEVNET_GENESIS) throw new Error('The configured Solana RPC must be on devnet.')
  }).catch(error => {
    verifiedCluster = undefined
    throw error
  })
  return verifiedCluster
}

function clientFor(wallet: PredictWallet) {
  return PmAmmClient.fromProvider(new AnchorProvider(connection, wallet, { commitment: COMMITMENT }), PROGRAM, COLLATERAL)
}

const readonlyClient = clientFor({
  publicKey: SystemProgram.programId,
  async signTransaction() { throw new Error('Connect a wallet to sign.') },
  async signAllTransactions() { throw new Error('Connect a wallet to sign.') },
})

export function marketExplorer(address: string) {
  return `https://explorer.solana.com/address/${address}?cluster=devnet`
}

export function swapExplorer(signature: string) {
  return `https://explorer.solana.com/tx/${signature}?cluster=devnet`
}

export async function readPredictMarkets(addresses: readonly string[]): Promise<ReadonlyMap<string, PredictMarket>> {
  await verifyDevnet()
  const { context, value } = await connection.getMultipleAccountsInfoAndContext(
    addresses.map(address => new PublicKey(address)), COMMITMENT,
  )
  const blockTime = await connection.getBlockTime(context.slot)
  if (blockTime === null) throw new Error('The confirmed block timestamp is unavailable. Refresh the market to try again.')

  const checkedAt = Date.now()
  const snapshots = new Map<string, PredictMarket>()
  for (const [index, info] of value.entries()) {
    if (!info?.owner.equals(PROGRAM)) continue
    try {
      const market = readonlyClient.program.coder.accounts.decode<MarketAccount>('market', info.data)
      if (!market.collateralMint.equals(COLLATERAL)) continue
      const address = addresses[index]
      snapshots.set(address, marketSnapshot(address, market, blockTime, context.slot, checkedAt))
    } catch {
      // An unavailable pool shouldn't block the other markets in the same batch.
    }
  }
  return snapshots
}

function marketSnapshot(address: string, market: MarketAccount, blockTime: number, slot: number, checkedAt: number): PredictMarket {
  const closesAt = market.endTs.toNumber()
  const lastAccrual = market.lastAccrualTs.toNumber()
  const now = Math.max(blockTime, lastAccrual)
  const status = market.resolved ? 'resolved' : now < market.startTs.toNumber() ? 'scheduled' : now < closesAt ? 'open' : 'closed'
  const winner = market.winningSide === 1 ? 'yes' : market.winningSide === 2 ? 'no' : null
  // Stored reserves and effective liquidity must be measured at the same time. See PREDICT's quote helpers.
  const liquidity = i80f48ToNumber(market.lZero) * Math.sqrt(Math.max(closesAt - now, 1))
  const scale = Math.sqrt(Math.max(closesAt - now, 1) / Math.max(closesAt - lastAccrual, 1))
  const reserves = { yes: i80f48ToNumber(market.reserveYes) * scale, no: i80f48ToNumber(market.reserveNo) * scale }
  const mark = liquidity > 0 ? priceFromReserves(reserves.yes, reserves.no, liquidity) : null
  if (mark !== null && (!Number.isFinite(mark) || mark < 0 || mark > 1)) {
    throw new Error('The PREDICT pool did not return a usable YES price.')
  }

  return {
    address, slot, checkedAt, observedAt: blockTime * 1000, closesAt: closesAt * 1000,
    status, winner, yesPrice: winner ? Number(winner === 'yes') : mark, reserves, liquidity,
    mints: { yes: market.yesMint, no: market.noMint },
  }
}

export function parseTokenAmount(value: string): bigint | null {
  if (value.length > 20 || !/^(?:\d+(?:\.\d{0,6})?|\.\d{1,6})$/.test(value)) return null
  const [whole, fraction = ''] = value.split('.')
  const amount = BigInt(whole || '0') * TOKEN_SCALE + BigInt(fraction.padEnd(6, '0'))
  return amount > BigInt(Number.MAX_SAFE_INTEGER) ? null : amount
}

export function formatTokenAmount(amount: bigint) {
  const sign = amount < 0n ? '−' : ''
  const absolute = amount < 0n ? -amount : amount
  const fraction = String(absolute % TOKEN_SCALE).padStart(6, '0').replace(/0+$/, '')
  return sign + [String(absolute / TOKEN_SCALE), fraction].filter(Boolean).join('.')
}

export function quoteSpot(market: PredictMarket, action: OrderAction, side: Outcome, amount: bigint): SpotQuote {
  if (market.status !== 'open' || market.liquidity <= 0) throw new Error('The AMM is not accepting trades.')
  if (amount <= 0n || amount > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('Enter a valid amount for this trade.')

  const { yes, no } = market.reserves
  const L = market.liquidity
  const feeRate = BigInt(SWAP_FEE_BPS)
  let output: bigint
  let fee: bigint
  let direction: SwapDirection
  if (action === 'buy') {
    fee = amount * feeRate / BASIS_POINTS
    const net = Number(amount - fee)
    if ((side === 'yes' ? no : yes) + net > 6 * L) throw new Error('Reduce the amount for this pool’s liquidity.')
    output = toTokenUnits(estimateSwapOutput(yes, no, L, net, side).output)
    direction = side === 'yes' ? 'usdcToYes' : 'usdcToNo'
  } else {
    // PREDICT's sell curve bounds z and takes the fee from the mUSDC output.
    const signedAmount = side === 'yes' ? -Number(amount) : Number(amount)
    const z = Math.max(-5.9, Math.min(5.9, (no - yes + signedAmount) / L))
    const base = z * capitalPhi(z) + phi(z)
    const gross = toTokenUnits(side === 'yes' ? no - L * base : yes - L * (base - z))
    fee = gross * feeRate / BASIS_POINTS
    output = gross - fee
    direction = side === 'yes' ? 'yesToUsdc' : 'noToUsdc'
  }

  const minimum = output * (BASIS_POINTS - SLIPPAGE_BPS) / BASIS_POINTS
  if (minimum <= 0n) throw new Error('This amount is too small for an executable quote.')
  return { marketAddress: market.address, action, side, direction, amount, output, fee, minimum }
}

function toTokenUnits(value: number): bigint {
  const amount = Math.floor(value)
  if (!Number.isSafeInteger(amount)) throw new Error('The pool cannot quote this amount.')
  return BigInt(Math.max(0, amount))
}

export async function readSpotBalances(owner: PublicKey, market: PredictMarket): Promise<SpotBalances> {
  await verifyDevnet()
  const addresses = [COLLATERAL, market.mints.yes, market.mints.no].map(mint => getAssociatedTokenAddressSync(mint, owner))
  const [wallet, ...tokenAccounts] = await connection.getMultipleAccountsInfo([owner, ...addresses], COMMITMENT)
  const [musdc, yes, no] = tokenAccounts.map((account, i) => tokenAccountAmount(addresses[i], account))
  return { sol: wallet?.lamports ?? 0, musdc, yes, no }
}

function tokenAccountAmount(address: PublicKey, account: AccountInfo<Buffer> | null) {
  return account === null ? 0n : unpackAccount(address, account).amount
}

export async function readSpotHoldings(owner: PublicKey, addresses: readonly string[]): Promise<ReadonlyMap<string, SpotHoldings>> {
  if (!addresses.length) return new Map()
  // Holdings do not depend on whether the market is still taking trades.
  const markets = [...(await readPredictMarkets(addresses)).values()]
  if (!markets.length) return new Map()
  const tokenAddresses = markets.flatMap(({ mints }) => [mints.yes, mints.no].map(mint => getAssociatedTokenAddressSync(mint, owner)))
  const accounts = await connection.getMultipleAccountsInfo(tokenAddresses, {
    commitment: COMMITMENT, minContextSlot: markets[0].slot,
  })
  if (accounts.length !== tokenAddresses.length) throw new Error('The RPC returned an incomplete token account batch.')

  function readOutcome(index: number) {
    try {
      return tokenAccountAmount(tokenAddresses[index], accounts[index])
    } catch {
      return null
    }
  }

  return new Map(markets.map((market, index) => [market.address, {
    yes: readOutcome(index * 2), no: readOutcome(index * 2 + 1),
  }]))
}

export async function submitSpotTrade(wallet: PredictWallet, displayed: SpotQuote) {
  const { marketAddress, action, side } = displayed
  const market = (await readPredictMarkets([marketAddress])).get(marketAddress)
  if (!market) throw new Error('This PREDICT market is unavailable on devnet.')
  const current = quoteSpot(market, action, side, displayed.amount)
  if (current.output < displayed.minimum) throw new Error('The quote moved. Refresh and review the updated price.')
  const balances = await readSpotBalances(wallet.publicKey, market)
  if (!balances.sol) throw new Error('This wallet needs devnet SOL to pay transaction fees.')
  if (balances[action === 'buy' ? 'musdc' : side] < displayed.amount) throw new Error('The wallet balance is too low for this trade.')

  // Keep the approved minimum from the ticket on-chain even if the reference changes before signing.
  try {
    return await clientFor(wallet).send.swap(new PublicKey(marketAddress), current.direction, Number(current.amount), Number(displayed.minimum))
  } catch (error) {
    if (error instanceof DevnetRateLimitError) {
      throw new Error('Solana devnet is rate-limiting requests. If you approved the swap, check your wallet activity before trying again.')
    }
    throw error
  }
}
