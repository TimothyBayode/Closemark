const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { mkdtemp, rm, symlink } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { test } = require('node:test')
const { Keypair } = require('@solana/web3.js')
const { buildProof, collectWindow, openObservationJournal, publishProof, readProofFile, verifyProof } = require('../observations.cjs')
const { loadApprovedSeries } = require('../series.cjs')
const { createApprovedConfig } = require('./fixture.cjs')

const termsFor = () => loadApprovedSeries(createApprovedConfig({ maker: Keypair.generate().publicKey,
  resolver: Keypair.generate().publicKey, time: 1_800_000_000 }))

function sampleAt(start, time) {
  return { slot: 1_000 + time - start, time, minReserve: 10_000_000,
    yesMicros: time >= start + 300 ? 900_000 : time >= start + 150 ? 600_000 : 400_001 }
}

test('one immutable window yields a reproducible, rounded-down price and content-addressed evidence', async t => {
  const terms = termsFor()
  const directory = await mkdtemp(join(tmpdir(), 'closemark-evidence-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const { start } = terms.config.schedule
  const samples = Array.from({ length: 22 }, (_, index) => sampleAt(start, start - 15 + index * 15))
  const proof = buildProof(terms, samples)
  assert.equal(proof.price, 500_000n, 'The first post-window observation does not contribute')
  assert.equal(proof.hash, createHash('sha256').update(proof.bytes).digest('hex'))
  const path = await publishProof(directory, proof)
  assert.equal(path, join(directory, `${proof.hash}.json`))
  assert.deepEqual(verifyProof(terms, await readProofFile(path)), proof)
  const link = join(directory, 'linked.json')
  await symlink(path, link)
  await assert.rejects(readProofFile(link), { code: 'ELOOP' })
  assert.throws(() => verifyProof(terms, Buffer.from(JSON.stringify(proof.report, null, 2))), { code: 'INVALID_EVIDENCE' })
  assert.throws(() => verifyProof(terms, Buffer.from(JSON.stringify({ ...proof.report, referencePool: String(Keypair.generate().publicKey) }))),
    { code: 'INVALID_EVIDENCE' })
})

test('evidence fails closed without start/end coverage or on gaps, closed samples, thin reserves or invalid slots', () => {
  const terms = termsFor()
  const { start } = terms.config.schedule
  const samples = Array.from({ length: 21 }, (_, index) => sampleAt(start, start + index * 15))
  const change = delta => samples.map((sample, index) => index === 5 ? { ...sample, ...delta } : sample)
  for (const invalid of [samples.slice(1), samples.slice(0, -1), samples.filter((_, index) => index !== 1 && index !== 2),
    change({ yesMicros: null }), change({ minReserve: 4_999_999 }), change({ slot: samples[4].slot })]) {
    assert.throws(() => buildProof(terms, invalid), { code: 'OBSERVATIONS_INSUFFICIENT' })
  }
  terms.config.settlement.minReserveBaseUnits = '10000001'
  assert.throws(() => buildProof(terms, samples), { code: 'OBSERVATIONS_INSUFFICIENT' })
})

test('a restarted collector uses the journal, tolerates a short RPC outage and does not fabricate missing samples', async t => {
  const terms = termsFor()
  const directory = await mkdtemp(join(tmpdir(), 'closemark-journal-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const path = join(directory, 'window.sqlite')
  const { start, end } = terms.config.schedule
  const first = openObservationJournal(path, terms)
  try {
    assert.throws(() => openObservationJournal(path, terms), /database is locked/)
    for (const time of [start - 15, start, start + 15, start + 30]) assert.equal(first.append(sampleAt(start, time)), true)
    assert.equal(first.append(sampleAt(start, start + 30)), false)
  } finally { first.close() }

  const journal = openObservationJournal(path, terms)
  let time = start + 45
  const chain = { readMarket: async reference => {
    assert.ok(reference.equals(terms.reference))
    if (time === start + 75) throw new Error('RPC temporarily unavailable')
    const { slot, time: blockTime, minReserve, yesMicros } = sampleAt(start, time === start + 45 ? start + 30 : time)
    return { slot, time: blockTime, open: true, end: end + 10, minReserveBaseUnits: BigInt(minReserve), yesPriceBaseUnits: BigInt(yesMicros) }
  } }
  const options = { terms, chain, journal, now: () => time, pause: async ms => { time += ms / 1_000 } }
  try {
    const proof = await collectWindow(options)
    assert.equal(proof.price, 500_000n)
    assert.equal(proof.report.samples.at(-1).time, end)
    assert.ok(!proof.report.samples.some(sample => [start + 45, start + 75].includes(sample.time)))
    assert.deepEqual(await collectWindow({ ...options, chain: { readMarket: async () => assert.fail('Sealed journal needs no RPC read') } }), proof)
  } finally { journal.close() }

  const different = termsFor()
  different.config.schedule.start++
  assert.throws(() => openObservationJournal(path, different), { code: 'INVALID_EVIDENCE' })
})

test('collection started too early or without confirmed coverage never produces a proof', async () => {
  const terms = termsFor()
  let time = terms.config.schedule.start - 41
  const journal = openObservationJournal(':memory:', terms)
  const options = { terms, journal, now: () => time, pause: async ms => { time += ms / 1_000 },
    chain: { readMarket: async () => { throw new Error('RPC unavailable') } } }
  try {
    await assert.rejects(collectWindow(options), { code: 'OBSERVATION_NOT_DUE' })
    time++
    await assert.rejects(collectWindow(options), { code: 'OBSERVATIONS_INSUFFICIENT' })
    assert.equal(time, terms.config.schedule.refundAfter)
    assert.deepEqual(journal.samples(), [])
  } finally { journal.close() }
})
