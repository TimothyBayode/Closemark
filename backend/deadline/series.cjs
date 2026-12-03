const { PublicKey } = require('@solana/web3.js')
const { COLLATERAL, FED_POOL, ONE_USDC, PREDICT_PROGRAM } = require('../../scripts/lib/deadline.cjs')

const MAX_QUANTITY = ((1n << 64n) - 1n) / ONE_USDC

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

function loadSeries(source, maker) {
  const { config, program, reference } = loadSeriesIdentity(source)
  if (config.status === 'draft') return { config, program, reference }
  if (config.status !== 'fixture') throw new TypeError('Only offline fixtures may issue quotes')

  const { execution, schedule, settlement } = config
  const resolver = address(config.resolver)
  if (!maker || execution?.maker !== maker.publicKey.toBase58() || execution.feePayerRole !== 'maker'
      || !resolver || !PublicKey.isOnCurve(resolver.toBytes()) || resolver.equals(maker.publicKey)) {
    throw new TypeError('Expected a fixture maker and a distinct resolver')
  }
  config.schedule = seriesSchedule(schedule, settlement)
  if (!config.schedule) throw new TypeError('Expected complete fixture series timestamps in Unix seconds')
  const maxQuantity = uint(execution.maxContractsPerQuote, MAX_QUANTITY)
  const reservationCap = uint(execution.maxReservedMakerCollateralBaseUnits)
  const minReserve = uint(settlement.minReserveBaseUnits)
  const policy = execution.pricingPolicy
  const long = uint(policy?.longEntryYesPriceBaseUnits, ONE_USDC - 1n)
  const short = uint(policy?.shortEntryYesPriceBaseUnits, ONE_USDC - 1n)
  if (!maxQuantity || !reservationCap || !minReserve || !isSecond(execution.quoteTtlSeconds)
      || policy?.kind !== 'fixture-fixed' || !long || !short || long < short
      || !isSecond(policy.maxReferenceAgeSeconds)) {
    throw new TypeError('Expected positive fixture quote limits and an explicit fixture pricing policy')
  }
  return { config, program, reference, resolver, maxQuantity, reservationCap, minReserve,
    prices: { long, short }, maxReferenceAge: policy.maxReferenceAgeSeconds }
}

module.exports = { address, uint, isSecond, MAX_QUANTITY, seriesSchedule, loadSeriesIdentity, loadSeries }
