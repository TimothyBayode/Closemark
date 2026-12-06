const { PublicKey } = require('@solana/web3.js')
const { COLLATERAL, FED_POOL, MAX_GAP_SECONDS, MIN_RESERVE_MICROS, ONE_USDC, PREDICT_PROGRAM } = require('../../scripts/lib/deadline.cjs')
const draft = require('./fed-series.devnet.draft.json')

const MAX_QUANTITY = ((1n << 64n) - 1n) / ONE_USDC
const MAX_PILOT_QUANTITY = 10n

function uint(value, max = (1n << 64n) - 1n) {
  if (typeof value !== 'string' || !/^(0|[1-9][0-9]{0,19})$/.test(value)) return null
  const number = BigInt(value)
  return number <= max ? number : null
}

function address(value) {
  if (typeof value !== 'string' || value.length < 32 || value.length > 44) return null
  try {
    const key = new PublicKey(value)
    return key.equals(PublicKey.default) ? null : key
  } catch {
    return null
  }
}

function walletAddress(value) {
  const key = address(value)
  return key && PublicKey.isOnCurve(key.toBytes()) ? key : null
}

const isSecond = value => Number.isSafeInteger(value) && value > 0

function seriesSchedule(schedule, settlement) {
  const { cutoff, start, end, refundAfter } = schedule ?? {}
  if (![cutoff, start, end, refundAfter].every(isSecond) || !(cutoff < start && start < end && end < refundAfter)
      || end - start !== settlement?.windowSeconds || refundAfter - end !== settlement?.refundGraceSeconds) return null
  return { cutoff, start, end, refundAfter }
}

function loadSeriesIdentity(source) {
  const config = structuredClone(source)
  if (!config || typeof config.seriesId !== 'string' || !/^[a-z0-9-]+$/.test(config.seriesId)) {
    throw new TypeError('Expected a deadline series ID')
  }
  const program = address(config.escrowProgram)
  const reference = address(config.reference?.pool)
  if (!program || !reference?.equals(FED_POOL) || config.reference.program !== PREDICT_PROGRAM.toBase58()
      || config.cluster !== 'devnet' || config.collateral?.mint !== COLLATERAL.toBase58()
      || config.collateral.decimals !== 6) {
    throw new TypeError('Expected the Fed series on Solana devnet with the pinned collateral')
  }
  return { config, program, reference }
}

function loadPinnedSeries(source) {
  const terms = loadSeriesIdentity(source)
  if (terms.config.seriesId !== draft.seriesId || terms.config.escrowProgram !== draft.escrowProgram) {
    throw new TypeError('Expected the pinned Fed series ID and deployed escrow program')
  }
  return terms
}

function readPilotTerms(config) {
  const { execution, settlement } = config
  const makerKey = walletAddress(execution?.maker)
  const resolver = walletAddress(config.resolver)
  const schedule = seriesSchedule(config.schedule, settlement)
  const maxQuantity = uint(execution?.maxContractsPerQuote, MAX_PILOT_QUANTITY)
  const reservationCap = uint(execution?.maxReservedMakerCollateralBaseUnits)
  const minReserve = uint(settlement?.minReserveBaseUnits)
  const quoteTtl = execution?.quoteTtlSeconds
  const policy = execution?.pricingPolicy
  const makerBuffer = uint(policy?.makerBufferBaseUnits, (ONE_USDC - 1n) / 2n)
  const maxReferenceAge = policy?.maxReferenceAgeSeconds
  const distinct = makerKey && resolver && !makerKey.equals(resolver)
  const validPolicy = policy?.kind === 'predict-fee-aware' && makerBuffer !== null && isSecond(maxReferenceAge)
  const validLimits = Boolean(maxQuantity && reservationCap && minReserve && isSecond(quoteTtl) && execution.feePayerRole === 'maker')
  // The Fed v1 resolver uses the proven five-minute algorithm and sampling
  // policy. Reject terms the resolver cannot honor, rather than ignoring them.
  const validObservations = settlement?.windowSeconds === 300 && settlement.refundGraceSeconds === 90
    && settlement.sampleIntervalSeconds === 15 && settlement.minObservations === 2
    && settlement.maxCoverageGapSeconds === MAX_GAP_SECONDS && minReserve !== null
    && minReserve >= BigInt(MIN_RESERVE_MICROS) && minReserve <= BigInt(Number.MAX_SAFE_INTEGER)
  return { makerKey, resolver, schedule, maxQuantity, reservationCap, minReserve, quoteTtl, makerBuffer, maxReferenceAge,
    distinct, validPolicy, validLimits, validObservations }
}

function loadApprovedSeries(source) {
  const terms = loadPinnedSeries(source)
  const { config } = terms
  if (config.status !== 'approved') throw new TypeError('Pilot execution requires a locally approved series')
  const { makerKey, resolver, schedule, maxQuantity, reservationCap, minReserve, quoteTtl, makerBuffer, maxReferenceAge,
    distinct, validPolicy, validLimits, validObservations } = readPilotTerms(config)
  if (!schedule || !distinct || !validPolicy || !validLimits || !validObservations || maxQuantity * ONE_USDC > reservationCap) {
    throw new TypeError('Approved pilot terms are incomplete or invalid; run deadline:devnet:check on the candidate')
  }
  config.schedule = schedule
  // Bind persisted signatures and reservations to the terms that produced them.
  // A changed schedule, role or pricing policy must not resume an old quote.
  const binding = JSON.stringify(['deadline-fed-devnet-v1', config.seriesId, config.escrowProgram, config.reference.pool,
    config.collateral.mint, String(makerKey), String(resolver), schedule, String(maxQuantity), String(reservationCap),
    String(minReserve), quoteTtl, String(makerBuffer), maxReferenceAge])
  return { ...terms, makerKey, resolver, maxQuantity, reservationCap, minReserve, makerBuffer, maxReferenceAge, binding }
}

function loadSeries(source, maker) {
  if (source?.status === 'approved') {
    const approved = loadApprovedSeries(source)
    if (!maker?.publicKey.equals(approved.makerKey)) throw new TypeError('The loaded signer is not the approved maker')
    return approved
  }
  const { config, program, reference } = loadSeriesIdentity(source)
  if (config.status === 'draft') return { config, program, reference }
  const fixture = config.status === 'fixture'
  if (!fixture && config.status !== 'live') throw new TypeError('Expected draft, live, approved or offline fixture terms')

  const { execution, schedule, settlement } = config
  const resolver = walletAddress(config.resolver)
  if (!maker || execution?.maker !== maker.publicKey.toBase58() || execution.feePayerRole !== 'maker'
      || !resolver || resolver.equals(maker.publicKey)) {
    throw new TypeError('Expected a maker wallet and a distinct resolver')
  }
  config.schedule = seriesSchedule(schedule, settlement)
  if (!config.schedule) throw new TypeError('Expected complete series timestamps in Unix seconds')
  const maxQuantity = uint(execution.maxContractsPerQuote, MAX_QUANTITY)
  const reservationCap = uint(execution.maxReservedMakerCollateralBaseUnits)
  const minReserve = uint(settlement.minReserveBaseUnits)
  const policy = execution.pricingPolicy
  if (!maxQuantity || !reservationCap || !minReserve || !isSecond(execution.quoteTtlSeconds)
      || !isSecond(policy?.maxReferenceAgeSeconds)) {
    throw new TypeError('Expected positive quote limits and a reference freshness limit')
  }
  const terms = { config, program, reference, makerKey: maker.publicKey, resolver, maxQuantity, reservationCap, minReserve,
    maxReferenceAge: policy.maxReferenceAgeSeconds }
  if (fixture) {
    const long = uint(policy?.longEntryYesPriceBaseUnits, ONE_USDC - 1n)
    const short = uint(policy?.shortEntryYesPriceBaseUnits, ONE_USDC - 1n)
    if (policy?.kind !== 'fixture-fixed' || !long || !short || long < short) {
      throw new TypeError('Expected an explicit fixture pricing policy')
    }
    return { ...terms, prices: { long, short } }
  }
  // Preserve the existing live mount's mark-plus-buffer pricing; approved
  // pilots have separate terms validation and size-aware PREDICT pricing.
  const makerBuffer = uint(policy?.makerBufferBaseUnits, (ONE_USDC - 1n) / 2n)
  if (policy?.kind !== 'predict-fee-aware' || makerBuffer === null) {
    throw new TypeError('Expected the fee-aware live pricing policy')
  }
  return { ...terms, makerBuffer }
}

module.exports = { address, walletAddress, uint, isSecond, MAX_PILOT_QUANTITY, loadSeriesIdentity, loadPinnedSeries,
  readPilotTerms, loadApprovedSeries, loadSeries }
