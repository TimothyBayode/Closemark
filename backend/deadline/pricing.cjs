const { SWAP_FEE_BPS } = require('@pm-amm/sdk')
const { capitalPhi, phi } = require('@pm-amm/sdk/math')
const { ONE_USDC } = require('../../scripts/lib/deadline.cjs')

const BPS = 10_000n
const NET_BPS = BPS - BigInt(SWAP_FEE_BPS)

function hasPricingState({ yes, no, liquidity }) {
  return [yes, no, liquidity].every(value => Number.isFinite(value) && value > 0 && value <= Number.MAX_SAFE_INTEGER)
}

// Benchmark the trader's side against buying the same number of spot YES or
// NO tokens. With d tokens out, the opposite-minus-bought reserve difference
// increases by d. The PREDICT curve then gives the required opposite reserve
// directly; its increase is the net mUSDC input before the PREDICT fee.
// https://predict-pm-amm.dev/helpers/pm-amm-helpers.ts
function predictEntry(market, side, quantity, buffer) {
  const { yes, no, liquidity: L, yesPriceBaseUnits: mark } = market
  const [bought, opposite] = side === 'long' ? [yes, no] : [no, yes]
  const z = (opposite - bought + Number(quantity * ONE_USDC)) / L
  if (Math.abs(z) > 5.9 || !Number.isFinite(z)) return null
  const nextOpposite = L * (z * capitalPhi(z) + phi(z))
  const net = Math.ceil(nextOpposite - opposite)
  if (!Number.isSafeInteger(net) || net <= 0) return null

  // PREDICT charges floor(gross * feeBps / 10_000) on a collateral buy.
  // Solve gross - floor(fee) >= net in integer units, then round the per-contract cost up.
  const gross = (BigInt(net) - 1n) * BPS / NET_BPS + 1n
  const unitCost = (gross + quantity - 1n) / quantity
  const sideMark = side === 'long' ? mark : ONE_USDC - mark
  const premium = (unitCost > sideMark ? unitCost : sideMark) + buffer
  if (premium <= 0n || premium >= ONE_USDC) return null
  return side === 'long' ? premium : ONE_USDC - premium
}

module.exports = { hasPricingState, predictEntry }
