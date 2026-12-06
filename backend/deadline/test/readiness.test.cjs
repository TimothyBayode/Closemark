const assert = require('node:assert/strict')
const { mkdtemp, rm, writeFile } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { test } = require('node:test')
const { ASSOCIATED_TOKEN_PROGRAM_ID } = require('@solana/spl-token')
const { Keypair, PublicKey, SystemProgram } = require('@solana/web3.js')
const draft = require('../fed-series.devnet.draft.json')
const { runCheck } = require('../check-devnet.cjs')
const { checkReadiness, readCandidate, TermsError } = require('../readiness.cjs')
const { createDeadlineService } = require('../service.cjs')
const { curveMarket } = require('./fixture.cjs')

const now = 1_800_000_000
const pubkey = () => Keypair.generate().publicKey
const codes = result => result.blockers.map(blocker => blocker.code)

function candidate() {
  const source = structuredClone(draft)
  const maker = pubkey()
  source.resolver = pubkey().toBase58()
  source.execution.maker = maker.toBase58()
  source.execution.pricingPolicy = { kind: 'predict-fee-aware', makerBufferBaseUnits: '1000', maxReferenceAgeSeconds: 15 }
  source.schedule = { cutoff: now + 120, start: now + 125, end: now + 425, refundAfter: now + 515 }
  const market = { ...curveMarket(), open: true, time: now - 3, end: now + 600, slot: 500,
    minReserveBaseUnits: 5_000_000n }
  const funds = { makerCollateral: 10_000_000n, makerLamports: 1_747_975n }
  const blockhash = pubkey().toBase58()
  const fundingReads = []
  const feeMessages = []
  const chain = {
    kind: 'devnet-readonly',
    readMarket: async () => market,
    readFunding: async request => { fundingReads.push(request); return funds },
    getRent: async () => ({ positionRent: 978_500n, vaultRent: 754_475n }),
    getLatestBlockhash: async () => ({ blockhash, lastValidBlockHeight: 150 }),
    getFee: async message => { feeMessages.push(message); return 5_000n * BigInt(message.header.numRequiredSignatures) },
  }
  return { source, maker, market, chain, funds, blockhash, fundingReads, feeMessages }
}

function assess({ source, chain, market }) {
  return checkReadiness({ terms: readCandidate(source), chain, market, now })
}

test('the default draft reports missing terms without reading maker funding or fees', async () => {
  const input = candidate()
  const result = await assess({ ...input, source: draft })
  assert.equal(result.status, 'blocked')
  assert.deepEqual(codes(result), ['SCHEDULE_REQUIRED', 'MAKER_REQUIRED', 'RESOLVER_REQUIRED', 'PRICING_POLICY_REQUIRED'])
  assert.equal(result.schedule, null)
  assert.equal(result.makerFunding, null)
  assert.deepEqual(input.fundingReads, [])
  assert.deepEqual(input.feeMessages, [])
})

test('candidate terms cannot change the pinned devnet identity or use approved pilot status', () => {
  for (const source of [null, [], { ...draft, status: 'fixture' }, { ...draft, status: 'approved' }, { ...draft, seriesId: 'different-series' },
    { ...draft, escrowProgram: pubkey().toBase58() }, { ...draft, cluster: 'mainnet-beta' },
    { ...draft, reference: { ...draft.reference, pool: pubkey().toBase58() } },
    { ...draft, reference: { ...draft.reference, program: pubkey().toBase58() } },
    { ...draft, collateral: { ...draft.collateral, mint: pubkey().toBase58() } },
    { ...draft, collateral: { ...draft.collateral, decimals: 9 } }]) {
    assert.throws(() => readCandidate(source), TermsError)
  }
})

test('a complete candidate checks the full cap and an unsigned three-signer open without enabling quotes', async () => {
  const input = candidate()
  const { source, maker, chain, market, blockhash } = input
  const result = await assess(input)
  assert.equal(result.status, 'checks-passed')
  assert.deepEqual(result.blockers, [])
  assert.deepEqual(result.schedule, source.schedule)
  assert.deepEqual(result.makerFunding, {
    address: maker.toBase58(), collateralBaseUnits: '10000000', requiredCollateralBaseUnits: '10000000',
    lamports: '1747975', oneOpenRentLamports: '1732975', oneOpenFeeLamports: '15000', oneOpenRequiredLamports: '1747975',
  })
  assert.deepEqual(input.fundingReads, [{ maker, minContextSlot: market.slot }])
  assert.equal(input.feeMessages.length, 1)
  const [message] = input.feeMessages
  assert.equal(message.recentBlockhash, blockhash)
  assert.equal(message.header.numRequiredSignatures, 3)
  assert.ok(message.accountKeys[0].equals(maker))
  assert.ok(!message.accountKeys.slice(0, 3).map(String).includes(source.resolver))
  assert.deepEqual(message.instructions.map(instruction => String(message.accountKeys[instruction.programIdIndex])),
    [SystemProgram.programId, ASSOCIATED_TOKEN_PROGRAM_ID, source.escrowProgram].map(String))

  const service = createDeadlineService({ config: source, chain, now: () => now })
  const series = await service.getSeries(source.seriesId)
  assert.equal(series.state, 'draft')
  assert.deepEqual(series.availableContracts, { long: '0', short: '0' })
  await assert.rejects(service.quote({ seriesId: source.seriesId }), { code: 'SERIES_NOT_OPEN' })
})

test('schedule must use ordered Unix seconds and leave more than one quote TTL before cutoff', async () => {
  const input = candidate()
  const { source } = input
  const { schedule } = source
  const ttl = source.execution.quoteTtlSeconds
  for (const [patch, expected] of [
    [{ cutoff: String(schedule.cutoff) }, ['SCHEDULE_REQUIRED']],
    [{ cutoff: schedule.start }, ['SCHEDULE_REQUIRED']],
    [{ end: schedule.end - 1 }, ['SCHEDULE_REQUIRED']],
    [{ refundAfter: schedule.refundAfter + 1 }, ['SCHEDULE_REQUIRED']],
    [{ cutoff: now }, ['CUTOFF_TOO_SOON']],
    [{ cutoff: now + ttl }, ['CUTOFF_TOO_SOON']],
    [{ cutoff: now + ttl + 1 }, []],
  ]) {
    const result = await assess({ ...input, source: { ...source, schedule: { ...schedule, ...patch } } })
    assert.deepEqual(codes(result), expected, JSON.stringify(patch))
  }
})

test('the reference must be open, fresh and liquid and close strictly after the observation ends', async () => {
  const input = candidate()
  const end = input.source.schedule.end
  const maxAge = input.source.execution.pricingPolicy.maxReferenceAgeSeconds
  for (const [patch, expected] of [
    [{ open: false }, ['REFERENCE_UNAVAILABLE']],
    [{ yesPriceBaseUnits: null }, ['REFERENCE_UNAVAILABLE']],
    [{ liquidity: NaN }, ['REFERENCE_UNAVAILABLE']],
    [{ minReserveBaseUnits: 4_999_999n }, ['REFERENCE_UNAVAILABLE']],
    [{ time: now - maxAge - 1 }, ['REFERENCE_STALE']],
    [{ time: now + 1 }, ['REFERENCE_STALE']],
    [{ end: end - 1 }, ['REFERENCE_CLOSES_TOO_EARLY']],
    [{ end }, ['REFERENCE_CLOSES_TOO_EARLY']],
    [{ end: end + 1, time: now - maxAge }, []],
  ]) {
    assert.deepEqual(codes(await assess({ ...input, market: { ...input.market, ...patch } })), expected)
  }
})

test('maker and resolver must be distinct public wallets, not PDAs or private-key material', async () => {
  const input = candidate()
  const { source } = input
  const [pda] = PublicKey.findProgramAddressSync([Buffer.from('test')], new PublicKey(source.escrowProgram))
  for (const [maker, resolver, expected] of [
    [source.execution.maker, source.execution.maker, 'ROLES_NOT_DISTINCT'],
    [pda.toBase58(), source.resolver, 'MAKER_REQUIRED'],
    [source.execution.maker, PublicKey.default.toBase58(), 'RESOLVER_REQUIRED'],
    [source.execution.maker, [], 'RESOLVER_REQUIRED'],
  ]) {
    const terms = { ...source, resolver, execution: { ...source.execution, maker } }
    assert.deepEqual(codes(await assess({ ...input, source: terms })), [expected])
  }
  assert.deepEqual(input.feeMessages, [])
})

test('proposed pricing fields, maker fee payer and reservation cap are checked', async () => {
  const input = candidate()
  const { source } = input
  const policy = source.execution.pricingPolicy
  for (const [patch, expected] of [
    [{ pricingPolicy: { ...policy, kind: 'fixture-fixed' } }, 'PRICING_POLICY_REQUIRED'],
    [{ pricingPolicy: { ...policy, makerBufferBaseUnits: '500000' } }, 'PRICING_POLICY_REQUIRED'],
    [{ pricingPolicy: { ...policy, maxReferenceAgeSeconds: 0 } }, 'PRICING_POLICY_REQUIRED'],
    [{ feePayerRole: 'trader' }, 'LIMITS_INVALID'],
    [{ maxReservedMakerCollateralBaseUnits: '9999999' }, 'LIMITS_EXCEED_CAP'],
    [{ maxContractsPerQuote: '11' }, 'LIMITS_INVALID'],
  ]) {
    const terms = { ...source, execution: { ...source.execution, ...patch } }
    assert.deepEqual(codes(await assess({ ...input, source: terms })), [expected])
  }
})

test('a valid but too wide pricing policy cannot pass preflight', async () => {
  const input = candidate()
  input.source.execution.pricingPolicy.makerBufferBaseUnits = '499999'
  assert.ok(codes(await assess(input)).includes('PRICING_UNAVAILABLE'))
})

test('preflight rejects an observation policy the Fed resolver cannot execute', async () => {
  for (const patch of [{ sampleIntervalSeconds: 20 }, { minObservations: 1 }, { maxCoverageGapSeconds: 60 },
    { minReserveBaseUnits: '4999999' }, { minReserveBaseUnits: '9007199254740992' }]) {
    const input = candidate()
    Object.assign(input.source.settlement, patch)
    assert.ok(codes(await assess(input)).includes('OBSERVATION_POLICY_INVALID'), JSON.stringify(patch))
  }
})

test('maker funding must cover the full reservation cap and the rent plus fee for one open', async () => {
  const input = candidate()
  input.funds.makerCollateral -= 1n
  input.funds.makerLamports -= 1n
  const result = await assess(input)
  assert.equal(result.status, 'blocked')
  assert.deepEqual(codes(result), ['MAKER_COLLATERAL_LOW', 'MAKER_SOL_LOW'])
  assert.equal(result.makerFunding.collateralBaseUnits, '9999999')
  assert.equal(result.makerFunding.lamports, '1747974')
})

test('null and failed fee estimates report a check error without hiding the funding snapshot', async () => {
  const input = candidate()
  for (const getFee of [async () => null, async () => { throw new Error('private provider details') }]) {
    const result = await assess({ ...input, chain: { ...input.chain, getFee } })
    assert.equal(result.status, 'check-error')
    assert.deepEqual(codes(result), ['OPEN_FEE_UNAVAILABLE'])
    assert.equal(result.makerFunding.collateralBaseUnits, '10000000')
    assert.equal(result.makerFunding.oneOpenRentLamports, '1732975')
    assert.equal(result.makerFunding.oneOpenFeeLamports, null)
    assert.equal(result.makerFunding.oneOpenRequiredLamports, null)
    assert.doesNotMatch(JSON.stringify(result), /private provider details/)
  }
})

test('a failed funding read is not treated as an unfunded wallet', async () => {
  const input = candidate()
  input.chain.readFunding = async () => { throw new Error('RPC unavailable') }
  const result = await assess(input)
  assert.equal(result.status, 'check-error')
  assert.deepEqual(codes(result), ['MAKER_CHECK_UNAVAILABLE'])
  assert.equal(result.makerFunding, null)
  assert.deepEqual(input.feeMessages, [])
})

test('the preflight command keeps quotes disabled for default, blocked, passing and failed checks', async t => {
  t.mock.method(Date, 'now', () => now * 1_000)
  const { source, chain } = candidate()
  const directory = await mkdtemp(join(tmpdir(), 'closemark-terms-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const termsFile = join(directory, 'candidate.json')
  await writeFile(termsFile, JSON.stringify(source))

  async function check(args, expectedCode, expectedStatus) {
    const output = []
    const exitCode = await runCheck({ args, createReader: async () => ({ ...chain, identitySlot: 490 }), write: text => output.push(text) })
    assert.equal(exitCode, expectedCode)
    assert.equal(output.length, 1)
    const report = JSON.parse(output[0])
    assert.equal(report.readiness.status, expectedStatus)
    assert.equal(report.state, 'draft')
    assert.equal(report.quotesEnabled, false)
  }

  await check([], 0, 'blocked')
  await check(['--terms', require.resolve('../fed-series.devnet.draft.json')], 2, 'blocked')
  await check(['--terms', termsFile], 0, 'checks-passed')
  chain.getFee = async () => null
  await check(['--terms', termsFile], 1, 'check-error')
})
