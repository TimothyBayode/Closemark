const assert = require('node:assert/strict')
const { test } = require('node:test')
const { SWAP_FEE_BPS } = require('@pm-amm/sdk')
const { estimateSwapOutput } = require('@pm-amm/sdk/math')
const { ONE_USDC } = require('../../../scripts/lib/deadline.cjs')
const { hasPricingState, predictEntry } = require('../pricing.cjs')
const { curveMarket } = require('./fixture.cjs')

test('fee-aware prices approximate the cost to buy the same size of YES and NO on PREDICT', () => {
  const market = curveMarket(-0.35)
  assert.ok(hasPricingState(market))
  const { yes, no, liquidity, yesPriceBaseUnits: mark } = market
  for (const [side, outcome] of [['long', 'yes'], ['short', 'no']]) {
    // Cross-check the inverse formula with the SDK's fixed-input buy calculator.
    for (const size of [1n, 6n, 10n]) {
      const entry = predictEntry(market, side, size, 0n)
      assert.ok(typeof entry === 'bigint' && entry > 0n && entry < ONE_USDC)
      assert.ok(side === 'long' ? entry > mark : entry < mark)
      const gross = size * (side === 'long' ? entry : ONE_USDC - entry)
      const net = Number(gross - gross * BigInt(SWAP_FEE_BPS) / 10_000n)
      const { output } = estimateSwapOutput(yes, no, liquidity, net, outcome)
      assert.ok(Math.abs(output - Number(size * ONE_USDC)) < 100, `For ${size} ${outcome}, got ${output} base units`)
      const buffered = predictEntry(market, side, size, 1000n)
      assert.equal(buffered, side === 'long' ? entry + 1000n : entry - 1000n)
    }
  }
  assert.ok(predictEntry(market, 'long', 10n, 0n) > predictEntry(market, 'long', 1n, 0n))
  assert.ok(predictEntry(market, 'short', 10n, 0n) < predictEntry(market, 'short', 1n, 0n))
})

test('invalid numeric state and prices that cannot collateralize both sides do not produce quotes', () => {
  const market = curveMarket()
  assert.equal(hasPricingState({ ...market, yes: Infinity }), false)
  assert.equal(hasPricingState({ ...market, no: -1 }), false)
  assert.equal(hasPricingState({ ...market, liquidity: 0 }), false)
  assert.equal(predictEntry(market, 'long', 1n, 499_999n), null)
  assert.equal(predictEntry(market, 'short', 1n, 499_999n), null)
  assert.equal(predictEntry(curveMarket(0, 1_000_000), 'long', 10n, 0n), null)
})
