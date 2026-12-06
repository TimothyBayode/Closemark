const assert = require('node:assert/strict')
const { test } = require('node:test')
const { ACCOUNT_SIZE, AccountLayout, MintLayout, TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } = require('@solana/spl-token')
const { Keypair, PublicKey, SYSVAR_CLOCK_PUBKEY, SystemProgram } = require('@solana/web3.js')
const { COLLATERAL, FED_POOL, POSITION_LEN, PREDICT_PROGRAM } = require('../../../scripts/lib/deadline.cjs')
const draft = require('../fed-series.devnet.draft.json')
const { createDevnetReader, createDevnetExecutor } = require('../devnet-chain.cjs')
const { createDeadlineService } = require('../service.cjs')
const { createApprovedConfig } = require('./fixture.cjs')

const program = new PublicKey(draft.escrowProgram)
const loader = new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111')
const sysvar = new PublicKey('Sysvar1111111111111111111111111111111111111')
const pubkey = () => Keypair.generate().publicKey
const info = (owner, data, executable = false, lamports = 1) => ({ owner, data, executable, lamports, rentEpoch: 0 })

function mintInfo(decimals = 6) {
  const mint = Buffer.alloc(MintLayout.span)
  MintLayout.encode({ mintAuthorityOption: 0, mintAuthority: PublicKey.default, supply: 1n,
    decimals, isInitialized: true, freezeAuthorityOption: 0, freezeAuthority: PublicKey.default }, mint)
  return info(TOKEN_PROGRAM_ID, mint)
}

function tokenInfo(owner, amount, { mint = COLLATERAL, frozen = false } = {}) {
  const data = Buffer.alloc(ACCOUNT_SIZE)
  AccountLayout.encode({ mint, owner, amount, delegateOption: 0, delegate: PublicKey.default,
    state: frozen ? 2 : 1, isNativeOption: 0, isNative: 0n, delegatedAmount: 0n,
    closeAuthorityOption: 0, closeAuthority: PublicKey.default }, data)
  return info(TOKEN_PROGRAM_ID, data)
}

function marketInfo(time) {
  // PREDICT SDK 0.2.0 market layout, also used by the escrow program.
  const data = Buffer.alloc(443)
  data.set([219, 190, 213, 55, 0, 227, 198, 154])
  data.set(COLLATERAL.toBytes(), 48)
  data.writeBigInt64LE(BigInt(time - 100), 176)
  data.writeBigInt64LE(BigInt(time + 600), 184)
  for (const [offset, amount] of [[192, 1_000_000n], [208, 20_000_000n], [224, 20_000_000n]]) {
    const fixed = amount << 48n
    data.writeBigUInt64LE(BigInt.asUintN(64, fixed), offset)
    data.writeBigUInt64LE(fixed >> 64n, offset + 8)
  }
  data.writeBigInt64LE(BigInt(time), 240)
  return info(PREDICT_PROGRAM, data)
}

function mockRpc() {
  const maker = pubkey()
  const trader = pubkey()
  const positionKey = pubkey()
  const blockhash = pubkey().toBase58()
  const time = 1_800_000_000
  const calls = []
  const clock = Buffer.alloc(40)
  clock.writeBigInt64LE(BigInt(time), 32)
  const state = {
    genesis: 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG',
    identity: [info(loader, Buffer.alloc(36), true), info(loader, Buffer.alloc(36), true), mintInfo()],
    market: marketInfo(time), slot: 1_200,
    funding: [info(SystemProgram.programId, Buffer.alloc(0), false, 12_000_000), tokenInfo(maker, 9_007_199_254_740_993n), tokenInfo(trader, 7n)],
    statuses: [], root: { blockHeight: 100, absoluteSlot: 1_100 }, position: null, clock: info(sysvar, clock),
  }
  const response = value => ({ context: { slot: state.slot }, value })
  const connection = {
    commitment: 'confirmed', getGenesisHash: async () => state.genesis,
    getMultipleAccountsInfoAndContext: async (keys, options) => {
      calls.push({ type: 'accounts', keys, options })
      if (keys.at(-1).equals(SYSVAR_CLOCK_PUBKEY)) return response([state.position, state.clock])
      return keys[0].equals(program)
        ? { context: { slot: 1_000 }, value: state.identity }
        : response(state.funding.slice(0, keys.length))
    },
    getAccountInfoAndContext: async (key, options) => {
      calls.push({ type: 'account', key, options })
      return response(key.equals(FED_POOL) ? state.market : state.position)
    },
    getBlockTime: async slot => { assert.equal(slot, state.slot); return time },
    getMinimumBalanceForRentExemption: async (size, commitment) => {
      assert.equal(commitment, 'confirmed')
      return size * 1_000
    },
    getLatestBlockhashAndContext: async options => {
      assert.deepEqual(options, { commitment: 'confirmed', minContextSlot: 1_000 })
      return response({ blockhash, lastValidBlockHeight: 150 })
    },
    isBlockhashValid: async (hash, options) => {
      assert.equal(hash, blockhash)
      assert.deepEqual(options, { commitment: 'confirmed', minContextSlot: 1_000 })
      return response(true)
    },
    getFeeForMessage: async (_message, commitment) => { assert.equal(commitment, 'confirmed'); return response(15_000) },
    getSignatureStatuses: async (signatures, options) => {
      calls.push({ type: 'signatures', signatures, options })
      return { context: { slot: state.signatureContextSlot ?? state.slot }, value: [state.statuses.shift() ?? null] }
    },
    getEpochInfo: async commitment => { calls.push({ type: 'root', commitment }); return state.root },
    sendRawTransaction: async (bytes, options) => {
      calls.push({ type: 'send', bytes, options })
      return state.submissionSignature
    },
  }
  return {
    chain: () => createDevnetReader({ config: draft, connection }),
    executor: config => createDevnetExecutor({ config, connection }),
    maker, trader, time, state, calls,
    fill: { signature: 'stored-signature', positionAddress: positionKey.toBase58(), lastValidBlockHeight: 150 },
  }
}

test('the devnet reader rejects the wrong cluster, programs, and collateral mint', async () => {
  const rpc = mockRpc()
  const genesis = rpc.state.genesis
  rpc.state.genesis = 'mainnet'
  await assert.rejects(rpc.chain(), /not a Solana devnet endpoint/)
  assert.equal(rpc.calls.length, 0)

  rpc.state.genesis = genesis
  rpc.state.identity[0].executable = false
  await assert.rejects(rpc.chain(), /Closemark escrow is not an executable/)
  rpc.state.identity[0].executable = true
  rpc.state.identity[1].owner = SystemProgram.programId
  await assert.rejects(rpc.chain(), /PREDICT is not an executable/)
  rpc.state.identity[1].owner = loader
  rpc.state.identity[2] = mintInfo(9)
  await assert.rejects(rpc.chain(), /six-decimal/)

  assert.deepEqual(rpc.calls[0].keys.map(String), [program, PREDICT_PROGRAM, COLLATERAL].map(String))
})

test('the pinned Fed mark is readable while the series remains a non-executable draft', async () => {
  const rpc = mockRpc()
  const chain = await rpc.chain()
  assert.equal(chain.kind, 'devnet-readonly')
  assert.equal(chain.send, undefined)
  const market = await chain.readMarket()
  assert.equal(market.open, true)
  assert.equal(market.yesPriceBaseUnits, 500_000n)
  assert.equal(market.minReserveBaseUnits, 20_000_000n)
  assert.equal(market.end, rpc.time + 600)
  await assert.rejects(chain.readMarket(pubkey()), /not the configured Fed reference/)

  let now = rpc.time
  const service = createDeadlineService({ config: draft, chain, now: () => now })
  const view = await service.getSeries(draft.seriesId)
  assert.equal(view.state, 'draft')
  assert.equal(view.schedule, null)
  assert.equal(view.referenceYesPriceBaseUnits, '500000')
  assert.deepEqual(view.availableContracts, { long: '0', short: '0' })
  await assert.rejects(service.quote({ seriesId: draft.seriesId }), { code: 'SERIES_NOT_OPEN' })
  await assert.rejects(service.fill('no-quote', {}), { code: 'SERIES_NOT_OPEN' })

  now += 41
  assert.equal((await service.getSeries(draft.seriesId)).referenceYesPriceBaseUnits, null)
  rpc.state.market.owner = SystemProgram.programId
  await assert.rejects(chain.readMarket(), /No PREDICT market/)
  assert.equal((await service.getSeries(draft.seriesId)).state, 'draft')
})

test('funding is read from one confirmed snapshot using exact mUSDC base units', async () => {
  const rpc = mockRpc()
  const chain = await rpc.chain()
  const request = { maker: rpc.maker, trader: rpc.trader, minContextSlot: 1_150 }
  assert.deepEqual(await chain.readFunding(request), {
    makerLamports: 12_000_000n, makerCollateral: 9_007_199_254_740_993n, traderCollateral: 7n,
  })
  const call = rpc.calls.at(-1)
  const expected = [rpc.maker, ...[rpc.maker, rpc.trader].map(wallet => getAssociatedTokenAddressSync(COLLATERAL, wallet))]
  assert.deepEqual(call.keys.map(String), expected.map(String))
  assert.deepEqual(call.options, { commitment: 'confirmed', minContextSlot: 1_150 })
  rpc.state.funding[2] = tokenInfo(rpc.trader, 7n, { frozen: true })
  assert.equal((await chain.readFunding(request)).traderCollateral, 0n)
  rpc.state.funding[2] = tokenInfo(rpc.trader, 7n, { mint: pubkey() })
  await assert.rejects(chain.readFunding(request), /Unexpected mUSDC token account/)
  rpc.state.slot = 1_149
  await assert.rejects(chain.readFunding(request), /stale or invalid slot/)
})

test('transaction estimates use confirmed blockhash and fee reads and the two rent sizes', async () => {
  const chain = await mockRpc().chain()
  assert.deepEqual(await chain.getRent(), { positionRent: BigInt(POSITION_LEN * 1_000), vaultRent: BigInt(ACCOUNT_SIZE * 1_000) })
  const latest = await chain.getLatestBlockhash()
  assert.equal(latest.lastValidBlockHeight, 150)
  assert.equal(await chain.isBlockhashValid(latest.blockhash), true)
  assert.equal(await chain.getFee({}), 15_000n)
})

test('position reads bind the escrow and Clock sysvar to the same finalized bank', async () => {
  const rpc = mockRpc()
  const chain = await rpc.chain()
  const position = new PublicKey(rpc.fill.positionAddress)
  rpc.state.position = info(program, Buffer.alloc(POSITION_LEN))
  // A newly initialized reader's confirmed identity slot can be ahead of the
  // finalized bank. A receipt verification supplies its own slot floor.
  rpc.state.slot = 990
  assert.deepEqual(await chain.readEscrows([position]), { slot: 990, chainTime: rpc.time, accounts: [rpc.state.position] })
  assert.deepEqual(rpc.calls.at(-1), { type: 'accounts', keys: [position, SYSVAR_CLOCK_PUBKEY],
    options: { commitment: 'finalized', minContextSlot: 0 } })
  await assert.rejects(chain.readEscrows([position], { minContextSlot: 991 }), /stale or invalid slot/)
  await assert.rejects(chain.readEscrows([position], { commitment: 'confirmed' }), /stale or invalid slot/)
  rpc.state.slot = 1_001
  assert.equal((await chain.readEscrows([position], { commitment: 'confirmed' })).chainTime, rpc.time)
  rpc.state.clock = info(SystemProgram.programId, Buffer.alloc(40))
  await assert.rejects(chain.readEscrows([position]), /Clock sysvar/)
  rpc.state.clock = info(sysvar, Buffer.alloc(40))
  await assert.rejects(chain.readEscrows([position]), /invalid chain time/)
})

test('confirmation reads the account at or after the landing slot and only finalized errors are terminal', async () => {
  const rpc = mockRpc()
  const chain = await rpc.chain()
  const error = { InstructionError: [2, 'InvalidArgument'] }
  rpc.state.statuses = [{ confirmationStatus: 'confirmed', err: null, slot: 1_180 }]
  rpc.state.position = info(program, Buffer.alloc(POSITION_LEN))
  const landed = await chain.inspectFill(rpc.fill)
  assert.equal(landed.signatureStatus, 'confirmed')
  assert.equal(landed.position, rpc.state.position)
  assert.deepEqual(rpc.calls.at(-1).options, { commitment: 'confirmed', minContextSlot: 1_180 })

  rpc.state.position = null
  rpc.state.statuses = [{ confirmationStatus: 'confirmed', err: error, slot: 1_160 },
    { confirmationStatus: 'finalized', err: error, slot: 1_160 }]
  assert.equal((await chain.inspectFill(rpc.fill)).signatureStatus, 'pending')
  assert.equal((await chain.inspectFill(rpc.fill)).signatureStatus, 'failed')
  assert.deepEqual(rpc.calls.at(-1).options, { commitment: 'finalized', minContextSlot: 1_160 })
})

test('expiry needs a finalized root plus a fresh history and position check', async () => {
  const rpc = mockRpc()
  const chain = await rpc.chain()
  rpc.state.root = { blockHeight: 150, absoluteSlot: 1_150 }
  assert.equal((await chain.inspectFill(rpc.fill)).blockhashExpired, false)
  rpc.state.root.blockHeight = 151
  const expired = await chain.inspectFill(rpc.fill)
  assert.equal(expired.signatureStatus, 'missing')
  assert.equal(expired.blockhashExpired, true)
  assert.deepEqual(rpc.calls.slice(-4).map(call => call.type), ['signatures', 'root', 'signatures', 'account'])
  assert.deepEqual(rpc.calls.at(-2).options, { searchTransactionHistory: true })
  assert.deepEqual(rpc.calls.at(-1).options, { commitment: 'finalized', minContextSlot: 1_150 })

  rpc.state.position = info(program, Buffer.alloc(POSITION_LEN))
  // A close always starts with an existing account. Expiry is about the
  // signature and blockhash; the service separately interprets the account.
  assert.equal((await chain.inspectFill(rpc.fill)).blockhashExpired, true)
  rpc.state.position = info(SystemProgram.programId, Buffer.alloc(0))
  assert.equal((await chain.inspectFill(rpc.fill)).blockhashExpired, true)
  rpc.state.position = info(program, Buffer.alloc(POSITION_LEN))
  rpc.state.statuses = [null, { confirmationStatus: 'finalized', err: null, slot: 1_145 }]
  assert.equal((await chain.inspectFill(rpc.fill)).signatureStatus, 'confirmed')
  rpc.state.signatureContextSlot = 1_149
  await assert.rejects(chain.inspectFill(rpc.fill), /stale or invalid slot/)
})

test('the approved devnet port submits once with preflight and waits for finality before releasing a fill', async () => {
  const rpc = mockRpc()
  const config = createApprovedConfig({ maker: rpc.maker, resolver: pubkey(), time: rpc.time })
  await assert.rejects(rpc.executor(draft), /locally approved/)
  await assert.rejects(rpc.executor({ ...config, escrowProgram: String(pubkey()) }), /pinned Fed series/)
  const genesis = rpc.state.genesis
  rpc.state.genesis = 'mainnet'
  await assert.rejects(rpc.executor(config), /not a Solana devnet endpoint/)
  assert.equal(rpc.calls.length, 0)

  rpc.state.genesis = genesis
  const chain = await rpc.executor(config)
  assert.equal(chain.kind, 'devnet-execution')
  rpc.state.submissionSignature = rpc.fill.signature
  const bytes = Buffer.from('serialized signed escrow transaction')
  await chain.send(bytes, rpc.fill.signature)
  assert.deepEqual(rpc.calls.at(-1), { type: 'send', bytes, options: {
    skipPreflight: false, preflightCommitment: 'confirmed', maxRetries: 0, minContextSlot: 1_000,
  } })
  assert.equal(rpc.calls.filter(call => call.type === 'send').length, 1)
  await assert.rejects(chain.send(bytes, 'different-signature'), /unexpected fill signature/)

  rpc.state.statuses = [{ confirmationStatus: 'confirmed', err: null, slot: 1_180 },
    { confirmationStatus: 'finalized', err: null, slot: 1_180 }]
  rpc.state.position = info(program, Buffer.alloc(POSITION_LEN))
  assert.equal((await chain.inspectFill(rpc.fill)).signatureStatus, 'pending')
  const finalized = await chain.inspectFill(rpc.fill)
  assert.equal(finalized.signatureStatus, 'confirmed')
  assert.equal(finalized.position, rpc.state.position)
  assert.deepEqual(rpc.calls.at(-1).options, { commitment: 'finalized', minContextSlot: 1_180 })
})
