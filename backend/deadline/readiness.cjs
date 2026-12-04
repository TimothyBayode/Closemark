const { Keypair, PublicKey } = require('@solana/web3.js')
const { ONE_USDC } = require('../../scripts/lib/deadline.cjs')
const draft = require('./fed-series.devnet.draft.json')
const { MAX_QUANTITY, address, isSecond, loadSeriesIdentity, seriesSchedule, uint } = require('./series.cjs')
const { createOpenTransaction } = require('./transactions.cjs')

class TermsError extends Error {}

function readCandidate(source) {
  let terms
  try { terms = loadSeriesIdentity(source) } catch {
    throw new TermsError('Expected the Fed devnet series with the pinned reference and mUSDC mint')
  }
  const { config } = terms
  if ((config.status !== 'draft' && config.status !== 'live') || config.seriesId !== draft.seriesId || config.escrowProgram !== draft.escrowProgram) {
    throw new TermsError('Keep the series ID, escrow program and draft or live status from the checked-in Fed config')
  }
  return terms
}

function walletAddress(value) {
  const key = address(value)
  return key && PublicKey.isOnCurve(key.toBytes()) ? key : null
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
  const { execution, settlement } = config
  const blockers = []
  const block = (code, message) => blockers.push({ code, message })
  const schedule = seriesSchedule(config.schedule, settlement)
  const maker = walletAddress(execution?.maker)
  const resolver = walletAddress(config.resolver)
  const distinct = maker && resolver && !maker.equals(resolver)
  const ttl = execution?.quoteTtlSeconds
  const cap = uint(execution?.maxReservedMakerCollateralBaseUnits)
  const size = uint(execution?.maxContractsPerQuote, MAX_QUANTITY)
  const minReserve = uint(settlement?.minReserveBaseUnits)
  const policy = execution?.pricingPolicy
  const validPolicy = policy?.kind === 'predict-fee-aware' && isSecond(policy.maxReferenceAgeSeconds)
    && uint(policy.makerBufferBaseUnits, (ONE_USDC - 1n) / 2n) !== null

  if (!schedule) block('SCHEDULE_REQUIRED', 'Set ordered UTC Unix seconds for cutoff, start, end and refundAfter matching the window and grace lengths.')
  if (!maker) block('MAKER_REQUIRED', 'Provide the funded devnet maker public wallet address.')
  if (!resolver) block('RESOLVER_REQUIRED', 'Provide the independent resolver public wallet address.')
  if (maker && resolver && !distinct) block('ROLES_NOT_DISTINCT', 'The maker and resolver must be different wallets.')
  if (!validPolicy) block('PRICING_POLICY_REQUIRED', 'Select the proposed fee-aware pricing policy with an explicit maker buffer and maximum reference age.')
  if (!size || !cap || !isSecond(ttl) || execution?.feePayerRole !== 'maker' || !minReserve) {
    block('LIMITS_INVALID', 'Set positive quote size, reservation, TTL and reserve limits, with the maker paying fees and rent.')
  } else if (size * ONE_USDC > cap) {
    block('LIMITS_EXCEED_CAP', 'The reservation cap must cover the maximum quote size even at the highest maker collateral per contract.')
  }

  if (schedule && isSecond(ttl) && schedule.cutoff - now <= ttl) {
    block('CUTOFF_TOO_SOON', 'Leave more than one quote TTL before the entry cutoff.')
  }
  if (schedule && market.end <= schedule.end) block('REFERENCE_CLOSES_TOO_EARLY', 'The Fed reference pool must close after the observation window.')
  if (!market.open || market.yesPriceBaseUnits === null || (minReserve && market.minReserveBaseUnits < minReserve)) {
    block('REFERENCE_UNAVAILABLE', 'The Fed reference pool is closed, unpriced or below the minimum liquidity.')
  } else if (validPolicy && (!isSecond(market.time) || market.time > now || now - market.time > policy.maxReferenceAgeSeconds)) {
    block('REFERENCE_STALE', 'The confirmed reference sample is outside the selected freshness limit.')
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
      const shouldEstimateFee = schedule && distinct && execution?.feePayerRole === 'maker'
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
