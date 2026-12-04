// Dev-only view of the deadline series while the real quote service is not
// mounted yet. It answers with exactly what the service returns for a draft
// series: no schedule, no maker, no capacity. It never issues a quote and it is
// not used in a production build (see vite.config.ts).
import { readFileSync } from 'node:fs'

const CONFIG_URL = new URL('../backend/deadline/fed-series.devnet.draft.json', import.meta.url)

function draftConfig() {
  return JSON.parse(readFileSync(CONFIG_URL, 'utf8'))
}

/** Maps the draft config onto the Series shape in backend/deadline/quote-fill-api.md. */
export function draftSeries(seriesId) {
  const config = draftConfig()
  if (config.seriesId !== seriesId) return null
  const { schedule } = config
  const complete = schedule && ['cutoff', 'start', 'end', 'refundAfter'].every(key => Number.isSafeInteger(schedule[key]) && schedule[key] > 0)
  return {
    seriesId: config.seriesId,
    cluster: config.cluster,
    state: config.status === 'draft' ? 'draft' : 'unavailable',
    escrowProgram: config.escrowProgram,
    referencePool: config.reference.pool,
    collateralMint: config.collateral.mint,
    collateralDecimals: config.collateral.decimals,
    schedule: complete ? { ...schedule } : null,
    resolver: config.resolver ?? null,
    maker: config.execution?.maker ?? null,
    feePayer: config.execution?.feePayerRole === 'maker' ? config.execution?.maker ?? null : null,
    referenceYesPriceBaseUnits: null,
    referenceObservedAt: null,
    availableContracts: { long: '0', short: '0' },
  }
}
