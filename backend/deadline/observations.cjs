const { randomUUID } = require('node:crypto')
const { constants } = require('node:fs')
const { open, rename, unlink, writeFile } = require('node:fs/promises')
const { join } = require('node:path')
const { DatabaseSync } = require('node:sqlite')
const { setTimeout: delay } = require('node:timers/promises')
const { calculateTwap, hashObservations, ONE_USDC } = require('../../scripts/lib/deadline.cjs')
const { DeadlineError } = require('./errors.cjs')
const { isSecond } = require('./series.cjs')

const MAX_SAMPLES = 512
const MAX_EVIDENCE_BYTES = 64 * 1024
const invalidEvidence = () => new DeadlineError(409, 'INVALID_EVIDENCE', 'Expected canonical observations for the approved Fed window')
const insufficient = () => new DeadlineError(409, 'OBSERVATIONS_INSUFFICIENT', 'The confirmed observations do not cover the window with sufficient liquidity; leave unsettled positions open for refund')

function header({ config }) {
  const { start, end } = config.schedule
  const { sampleIntervalSeconds, minObservations, maxCoverageGapSeconds, minReserveBaseUnits } = config.settlement
  return { schema: 'closemark-fed-observations-v1', cluster: config.cluster, seriesId: config.seriesId,
    referencePool: config.reference.pool, start, end, sampleIntervalSeconds, minObservations, maxCoverageGapSeconds, minReserveBaseUnits }
}

function observation(sample, { config }) {
  const { slot, time, minReserve, yesMicros } = sample ?? {}
  const { start, refundAfter } = config.schedule
  if (!isSecond(slot) || !isSecond(time) || time < start - config.settlement.maxCoverageGapSeconds || time >= refundAfter
      || !Number.isSafeInteger(minReserve) || minReserve < 0
      || (yesMicros !== null && (!Number.isSafeInteger(yesMicros) || yesMicros < 0 || yesMicros > Number(ONE_USDC)))) {
    throw invalidEvidence()
  }
  return { slot, time, minReserve, yesMicros }
}

function buildProof(terms, input) {
  if (!Array.isArray(input) || input.length > MAX_SAMPLES) throw invalidEvidence()
  const samples = input.map(sample => observation(sample, terms))
  const { start, end, minReserveBaseUnits } = header(terms)
  // A confirmed sample at or after the end bounds the collection. It does
  // not contribute a price; the last in-window sample covers the tail.
  if (!samples.length || samples.at(-1).time < end || samples.slice(0, -1).some(sample => sample.time >= end)) throw insufficient()
  let price
  try {
    price = calculateTwap(samples, start, end, { minimumReserveMicros: Number(minReserveBaseUnits) })
  } catch {
    throw insufficient()
  }
  const report = { ...header(terms), samples }
  return { report, price, hash: hashObservations(report).toString('hex'), bytes: Buffer.from(JSON.stringify(report)) }
}

function verifyProof(terms, bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length > MAX_EVIDENCE_BYTES) throw invalidEvidence()
  let report
  try { report = JSON.parse(bytes.toString('utf8')) } catch { throw invalidEvidence() }
  const proof = buildProof(terms, report?.samples)
  if (!proof.bytes.equals(bytes)) throw invalidEvidence()
  return proof
}

function openObservationJournal(path, terms) {
  const identity = JSON.stringify(header(terms))
  const db = new DatabaseSync(path)
  try {
    db.exec(`PRAGMA synchronous = FULL; PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE;
      CREATE TABLE IF NOT EXISTS observation_window (id INTEGER PRIMARY KEY CHECK (id = 1), identity TEXT NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS observation_samples (
        slot INTEGER PRIMARY KEY, time INTEGER NOT NULL, minReserve INTEGER NOT NULL, yesMicros INTEGER
      ) STRICT;`)
    const row = db.prepare('SELECT identity FROM observation_window WHERE id = 1').get()
    if (row && row.identity !== identity) throw invalidEvidence()
    if (!row) db.prepare('INSERT INTO observation_window VALUES (1, ?)').run(identity)
    db.exec('COMMIT')
  } catch (error) {
    db.close()
    throw error
  }
  const all = db.prepare('SELECT slot, time, minReserve, yesMicros FROM observation_samples ORDER BY slot')
  const last = db.prepare('SELECT slot, time FROM observation_samples ORDER BY slot DESC LIMIT 1')
  const insert = db.prepare('INSERT INTO observation_samples VALUES (?, ?, ?, ?)')
  return {
    append(input) {
      const sample = observation(input, terms)
      const previous = last.get()
      if (previous && (sample.slot <= previous.slot || previous.time >= terms.config.schedule.end)) return false
      if ((previous && sample.time < previous.time) || all.all().length >= MAX_SAMPLES) throw invalidEvidence()
      insert.run(sample.slot, sample.time, sample.minReserve, sample.yesMicros)
      return true
    },
    last: () => last.get(), samples: () => all.all(), close: () => db.close(),
  }
}

async function collectWindow({ terms, chain, journal, now = () => Math.floor(Date.now() / 1000), pause = delay, onSample = () => {} }) {
  const { start, end, refundAfter } = terms.config.schedule
  const { sampleIntervalSeconds, maxCoverageGapSeconds } = terms.config.settlement
  if (journal.last()?.time >= end) return buildProof(terms, journal.samples())
  if (now() < start - maxCoverageGapSeconds) {
    throw new DeadlineError(409, 'OBSERVATION_NOT_DUE', 'Start collecting within 40 seconds before the observation window')
  }
  while (now() < refundAfter) {
    const market = await chain.readMarket(terms.reference).catch(() => null)
    if (market && market.time <= now() && market.time >= start - maxCoverageGapSeconds && market.time < refundAfter) {
      const sample = { slot: market.slot, time: market.time, minReserve: Number(market.minReserveBaseUnits),
        yesMicros: market.open && market.end > end && market.yesPriceBaseUnits != null ? Number(market.yesPriceBaseUnits) : null }
      if (journal.append(sample)) onSample(sample)
      if (journal.last()?.time >= end) return buildProof(terms, journal.samples())
    }
    const wait = Math.min(sampleIntervalSeconds, refundAfter - now())
    if (wait > 0) await pause(wait * 1_000)
  }
  throw insufficient()
}

async function readProofFile(path) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = await file.stat()
    if (!stat.isFile() || stat.size > MAX_EVIDENCE_BYTES) throw invalidEvidence()
    return await file.readFile()
  } finally {
    await file.close()
  }
}

async function publishProof(directory, proof) {
  const path = join(directory, `${proof.hash}.json`)
  const temp = join(directory, `.${randomUUID()}.tmp`)
  await writeFile(temp, proof.bytes, { flag: 'wx', mode: 0o600, flush: true })
  try {
    await rename(temp, path)
  } catch (error) {
    await unlink(temp).catch(() => {})
    throw error
  }
  return path
}

module.exports = { buildProof, verifyProof, readProofFile, publishProof, openObservationJournal, collectWindow }
