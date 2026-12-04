const { readFile } = require('node:fs/promises')
const { parseArgs } = require('node:util')
const draft = require('./fed-series.devnet.draft.json')
const { createDevnetReader, DevnetReadError } = require('./devnet-chain.cjs')
const { readCandidate, checkReadiness, TermsError } = require('./readiness.cjs')

async function candidateFile(path) {
  try { return JSON.parse(await readFile(path, 'utf8')) } catch {
    throw new TermsError('Could not read the terms JSON file. Use a copy of the Fed draft, not a wallet keypair file.')
  }
}

async function runCheck({ args = process.argv.slice(2), createReader = createDevnetReader, write = console.log } = {}) {
  const { values } = parseArgs({ args, options: { terms: { type: 'string' }, help: { type: 'boolean', short: 'h' } } })
  if (values.help) {
    write('Usage: npm run deadline:devnet:check -- [--terms <candidate.json>]')
    return 0
  }
  const terms = readCandidate(values.terms === undefined ? draft : await candidateFile(values.terms))
  const { config } = terms
  const chain = await createReader({ config })
  const market = await chain.readMarket()
  const readiness = await checkReadiness({ terms, chain, market })
  write(JSON.stringify({
    seriesId: config.seriesId, state: config.status, cluster: config.cluster,
    quotesEnabled: config.status === 'live',
    identitySlot: chain.identitySlot,
    escrowProgram: config.escrowProgram, predictProgram: config.reference.program,
    collateralMint: config.collateral.mint, collateralDecimals: config.collateral.decimals,
    reference: {
      address: config.reference.pool, slot: market.slot, open: market.open,
      observedAtUtc: new Date(market.time * 1000).toISOString(),
      closesAtUtc: new Date(market.end * 1000).toISOString(),
      yesPriceBaseUnits: market.yesPriceBaseUnits?.toString() ?? null,
      minReserveBaseUnits: String(market.minReserveBaseUnits),
    },
    readiness,
  }, null, 2))
  if (readiness.status === 'check-error') return 1
  return values.terms !== undefined && readiness.status === 'blocked' ? 2 : 0
}

if (require.main === module) {
  runCheck().then(code => { process.exitCode = code }).catch(error => {
    // Some providers put credentials in the endpoint URL.
    const safe = error instanceof DevnetReadError || error instanceof TermsError
      || error.code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION' || error.code === 'ERR_PARSE_ARGS_INVALID_OPTION_VALUE'
      || error.message === 'The RPC is not a Solana devnet endpoint'
    const message = safe || !process.env.CLOSEMARK_DEVNET_RPC_URL ? error.message : 'Could not complete checks against the configured RPC'
    console.error(`Devnet preflight failed: ${message}`)
    process.exitCode = 1
  })
}

module.exports = { runCheck }
