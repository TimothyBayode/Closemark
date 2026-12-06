const { Keypair } = require('@solana/web3.js')
const { ONE_USDC } = require('../../scripts/lib/deadline.cjs')
const { MAX_PILOT_QUANTITY, isSecond, loadPinnedSeries, readPilotTerms } = require('./series.cjs')
const { createOpenTransaction } = require('./transactions.cjs')
const { hasPricingState, predictEntry } = require('./pricing.cjs')

class TermsError extends Error {}

function readCandidate(source) {
  let terms
  try { terms = loadPinnedSeries(source) } catch {
    throw new TermsError('Expected the pinned Fed devnet series, escrow, reference and mUSDC mint')
  }
  if (terms.config.status !== 'draft' && terms.config.status !== 'live') {
    throw new TermsError('Use draft or existing live terms for read-only preflight, not approved pilot terms')
  }
  return terms
}

async function estimateOpenFee({ chain, program, reference, maker, resolver, schedule, positionRent }) {
  const latest = await chain.getLatestBlockhash()
  // The regular open message has three signers. Only public keys are needed
  // to compile it for getFeeForMessage; nothing is signed or simulated.
  const { tx } = createOpenTransaction({
    program, reference, maker, resolver, schedule, latest, positionRent,
    position: Keypair.generate().publicKey, trader: Keypair.generate().publicKey,
    side: 'long', quantity: 1n, entry: ONE_USDC / 2n,
  })
  return chain.getFee(tx.compileMessage())
}

async function checkReadiness({ terms, chain, market, now = Math.floor(Date.now() / 1_000) }) {
  const { config, program, reference } = terms
  const blockers = []
  const block = (code, message) => blockers.push({ code, message })
  const { makerKey: maker, resolver, schedule, maxQuantity: size, reservationCap: cap, minReserve, quoteTtl: ttl,
    makerBuffer, maxReferenceAge, distinct, validPolicy, validLimits, validObservations } = readPilotTerms(config)

  if (!schedule) block('SCHEDULE_REQUIRED', 'Set ordered UTC Unix seconds for cutoff, start, end and refundAfter matching the window and grace lengths.')
  if (!maker) block('MAKER_REQUIRED', 'Provide the funded devnet maker public wallet address.')
  if (!resolver) block('RESOLVER_REQUIRED', 'Provide the independent resolver public wallet address.')
  if (maker && resolver && !distinct) block('ROLES_NOT_DISTINCT', 'The maker and resolver must be different wallets.')
  if (!validPolicy) block('PRICING_POLICY_REQUIRED', 'Select the proposed fee-aware pricing policy with an explicit maker buffer and maximum reference age.')
  if (!validObservations) block('OBSERVATION_POLICY_INVALID', 'Use the Fed v1 five-minute window, 90-second grace, 15-second sampling, two observations, a 40-second maximum gap and at least five tokens per reserve.')
  if (!validLimits) {
    block('LIMITS_INVALID', `Set positive reservation, TTL and reserve limits, and a quote size of at most ${MAX_PILOT_QUANTITY}, with the maker paying fees and rent.`)
  } else if (size * ONE_USDC > cap) {
    block('LIMITS_EXCEED_CAP', 'The reservation cap must cover the maximum quote size even at the highest maker collateral per contract.')
  }

  if (schedule && isSecond(ttl) && schedule.cutoff - now <= ttl) {
    block('CUTOFF_TOO_SOON', 'Leave more than one quote TTL before the entry cutoff.')
  }
  if (schedule && market.end <= schedule.end) block('REFERENCE_CLOSES_TOO_EARLY', 'The Fed reference pool must close after the observation window.')
  if (!market.open || typeof market.yesPriceBaseUnits !== 'bigint' || market.yesPriceBaseUnits < 0n
      || market.yesPriceBaseUnits > ONE_USDC || !hasPricingState(market)
      || (minReserve && market.minReserveBaseUnits < minReserve)) {
    block('REFERENCE_UNAVAILABLE', 'The Fed reference pool is closed, unpriced or below the minimum liquidity.')
  } else if (validPolicy && (!isSecond(market.time) || market.time > now || now - market.time > maxReferenceAge)) {
    block('REFERENCE_STALE', 'The confirmed reference sample is outside the selected freshness limit.')
  } else if (validPolicy && ['long', 'short'].some(side => predictEntry(market, side, 1n, makerBuffer) === null)) {
    block('PRICING_UNAVAILABLE', 'The fee-aware policy cannot price at least one contract on each side of the current pool.')
  }

  let makerFunding = null
  let checkFailed = false
  const unavailable = (code, message) => {
    checkFailed = true
    block(code, message)
  }
  if (maker) {
    try {
      const [funds, rent] = await Promise.all([chain.readFunding({ maker, minContextSlot: market.slot }), chain.getRent()])
      const rentLamports = rent.positionRent + rent.vaultRent
      const shouldEstimateFee = schedule && distinct && config.execution?.feePayerRole === 'maker'
      const fee = shouldEstimateFee
        ? await estimateOpenFee({ chain, program, reference, maker, resolver, schedule, positionRent: rent.positionRent }).catch(() => null)
        : null
      const requiredLamports = fee === null ? null : rentLamports + fee
      makerFunding = {
        address: maker.toBase58(), collateralBaseUnits: String(funds.makerCollateral),
        requiredCollateralBaseUnits: cap?.toString() ?? null, lamports: String(funds.makerLamports),
        oneOpenRentLamports: String(rentLamports), oneOpenFeeLamports: fee?.toString() ?? null,
        oneOpenRequiredLamports: requiredLamports?.toString() ?? null,
      }
      if (cap && funds.makerCollateral < cap) block('MAKER_COLLATERAL_LOW', 'The maker mUSDC balance does not cover the configured reservation cap.')
      if (funds.makerLamports < (requiredLamports ?? rentLamports)) {
        block('MAKER_SOL_LOW', requiredLamports === null ? 'The maker SOL balance does not cover rent for one open.'
          : 'The maker SOL balance does not cover rent and the estimated fee for one open.')
      }
      if (shouldEstimateFee && fee === null) {
        unavailable('OPEN_FEE_UNAVAILABLE', 'Could not estimate the transaction fee for an unsigned open message.')
      }
    } catch {
      unavailable('MAKER_CHECK_UNAVAILABLE', 'Could not verify the maker balances or account rent.')
    }
  }

  const status = checkFailed ? 'check-error' : blockers.length ? 'blocked' : 'checks-passed'
  return { status, blockers, schedule, makerFunding }
}

module.exports = { readCandidate, checkReadiness, TermsError }
