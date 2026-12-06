import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer as createHttpServer } from 'node:http'
import { createRequire } from 'node:module'
import { json } from 'node:stream/consumers'
import { after, before, beforeEach, test } from 'node:test'
import { AccountLayout, getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID } from '@solana/spl-token'
import { Keypair, PublicKey } from '@solana/web3.js'
import { createServer as createViteServer } from 'vite'

const require = createRequire(import.meta.url)
const { BN, BorshAccountsCoder } = require('@anchor-lang/core')
const coder = new BorshAccountsCoder(require('@pm-amm/sdk/idl/pm_amm.json'))
const { COLLATERAL, PREDICT_PROGRAM } = require('./lib/deadline.cjs')
const GENESIS = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG'
const SLOT = 999
const BLOCK_TIME = 1_800_000_000
const OWNER = Keypair.generate().publicKey
const OTHER = Keypair.generate().publicKey
const ata = (mint, owner = OWNER) => getAssociatedTokenAddressSync(mint, owner).toBase58()

function rpcAccount(owner, data) {
  return { owner: owner.toBase58(), lamports: 2_039_280, executable: false, rentEpoch: 0, data: [data.toString('base64'), 'base64'] }
}

async function marketAccount({ yes, no }, { closed = false, resolved = false } = {}) {
  const zero = new BN(0)
  const fixed = new BN(50_000_000).ushln(48)
  const nil = PublicKey.default
  const data = await coder.encode('Market', {
    authority: nil, market_id: zero, collateral_mint: COLLATERAL, yes_mint: yes, no_mint: no, vault: nil,
    start_ts: new BN(BLOCK_TIME - 600), end_ts: new BN(BLOCK_TIME + (closed || resolved ? -5 : 600)),
    l_zero: fixed, reserve_yes: fixed, reserve_no: fixed, last_accrual_ts: new BN(BLOCK_TIME - 10),
    cum_yes_per_share: zero, cum_no_per_share: zero, total_yes_distributed: zero, total_no_distributed: zero,
    total_lp_shares: zero, resolved, winning_side: resolved ? 2 : 0, bump: 0, name: Buffer.alloc(64),
    initial_price_bps: 5000, group: nil, unclaimed_excess_yes: zero, unclaimed_excess_no: zero,
  })
  return rpcAccount(PREDICT_PROGRAM, data)
}

function tokenAccount(mint, owner, amount) {
  const data = Buffer.alloc(AccountLayout.span)
  AccountLayout.encode({
    mint, owner, amount, state: 1, delegateOption: 0, delegate: PublicKey.default, isNativeOption: 0,
    isNative: 0n, delegatedAmount: 0n, closeAuthorityOption: 0, closeAuthority: PublicKey.default,
  }, data)
  return rpcAccount(TOKEN_PROGRAM_ID, data)
}

let vite, api, pools, mints, fixture, accounts, failedBalanceBatch, batches
const rpc = createHttpServer(async (request, response) => {
  const { id, method, params } = await json(request)
  let result, error
  if (method === 'getGenesisHash') result = GENESIS
  else if (method === 'getBlockTime') result = BLOCK_TIME
  else if (method === 'getMultipleAccounts') {
    const [keys, config] = params
    batches.push({ keys, config })
    const value = keys.map(key => accounts.get(key) ?? null)
    if (config.minContextSlot && failedBalanceBatch === 'error') error = { code: -32000, message: 'Test RPC unavailable' }
    else result = { context: { slot: SLOT }, value: config.minContextSlot && failedBalanceBatch === 'short' ? value.slice(0, -1) : value }
  } else error = { code: -32601, message: 'Unexpected RPC method in holdings test' }
  response.setHeader('content-type', 'application/json')
  response.end(JSON.stringify({ jsonrpc: '2.0', id, result, error }))
})

before(async () => {
  rpc.listen(0, '127.0.0.1')
  await once(rpc, 'listening')
  process.env.VITE_SOLANA_RPC_URL = `http://127.0.0.1:${rpc.address().port}`
  vite = await createViteServer({
    configFile: false, envFile: false, optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, watch: null, ws: false },
  })
  api = await vite.ssrLoadModule('/lib/predict-market.ts')
  const { MARKET_CATALOG } = await vite.ssrLoadModule('/lib/market-catalog.ts')
  pools = MARKET_CATALOG.map(market => market.address)
  mints = pools.map(() => ({ yes: Keypair.generate().publicKey, no: Keypair.generate().publicKey }))
  fixture = new Map(await Promise.all(pools.map(async (address, i) => [address, await marketAccount(mints[i], { closed: i === 1, resolved: i === 2 })])))
  fixture.set(ata(mints[0].yes), tokenAccount(mints[0].yes, OWNER, 1_234_567n))
  fixture.set(ata(mints[1].no), tokenAccount(mints[1].no, OWNER, 2_000_000n))
  fixture.set(ata(mints[2].yes), tokenAccount(mints[2].yes, OWNER, 500_000n))
})

beforeEach(() => {
  accounts = new Map(fixture)
  failedBalanceBatch = null
  batches = []
})

after(async () => {
  await vite?.close()
  await new Promise(resolve => rpc.close(resolve))
})

test('batches confirmed outcome accounts for all catalog markets, including closed and resolved markets', async () => {
  const holdings = await api.readSpotHoldings(OWNER, pools)
  assert.deepEqual([...holdings.keys()], pools)
  assert.deepEqual(holdings.get(pools[0]), { yes: 1_234_567n, no: 0n })
  assert.deepEqual(holdings.get(pools[1]), { yes: 0n, no: 2_000_000n })
  assert.deepEqual(holdings.get(pools[2]), { yes: 500_000n, no: 0n })
  assert.deepEqual(batches.map(batch => batch.keys), [pools, mints.flatMap(({ yes, no }) => [ata(yes), ata(no)])])
  assert.ok(batches.every(({ config }) => config.commitment === 'confirmed'))
  assert.equal(batches[1].config.minContextSlot, SLOT)
})

test('reads fresh YES and NO balances that match the Fed spot ticket after buys and sells', async () => {
  const [fed] = pools
  const market = (await api.readPredictMarkets([fed])).get(fed)
  assert.equal(market.status, 'open')
  const { yes, no } = mints[0]
  // Simulate four confirmed balance updates: buy YES, buy NO, sell YES, sell NO.
  for (const [yesAmount, noAmount] of [[4_000_000n, 0n], [4_000_000n, 2n], [1_234_567n, 2n], [1_234_567n, 0n]]) {
    accounts.set(ata(yes), tokenAccount(yes, OWNER, yesAmount))
    accounts.set(ata(no), tokenAccount(no, OWNER, noAmount))
    const holdings = await api.readSpotHoldings(OWNER, pools)
    const spot = await api.readSpotBalances(OWNER, market)
    assert.deepEqual(holdings.get(fed), { yes: yesAmount, no: noAmount })
    assert.deepEqual(holdings.get(fed), { yes: spot.yes, no: spot.no })
  }
  assert.deepEqual((await api.readSpotHoldings(OTHER, pools)).get(fed), { yes: 0n, no: 0n })
})

test('does not report zero for missing market data or a malformed token account', async () => {
  accounts.delete(pools[1])
  accounts.set(ata(mints[0].no), rpcAccount(TOKEN_PROGRAM_ID, Buffer.alloc(0)))
  const holdings = await api.readSpotHoldings(OWNER, pools)
  assert.equal(holdings.has(pools[1]), false)
  assert.deepEqual(holdings.get(pools[0]), { yes: 1_234_567n, no: null })
  assert.deepEqual(holdings.get(pools[3]), { yes: 0n, no: 0n })
})

test('a failed or incomplete balance batch is retryable and not reported as zero shares', async () => {
  failedBalanceBatch = 'error'
  await assert.rejects(api.readSpotHoldings(OWNER, pools), /Test RPC unavailable/)
  failedBalanceBatch = 'short'
  await assert.rejects(api.readSpotHoldings(OWNER, pools), /incomplete token account batch/)
  failedBalanceBatch = null
  assert.deepEqual((await api.readSpotHoldings(OWNER, pools)).get(pools[0]), { yes: 1_234_567n, no: 0n })
})
