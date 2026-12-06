// Standalone HTTP server for the deadline quote service, used behind a tunnel
// during the demo and as the production mount point until a host is chosen.
//
//   CLOSEMARK_MAKER_KEYPAIR=.keys/maker.json npm run deadline:serve
//
// It requires a funded maker keypair, a terms file and a reachable devnet RPC.
// The service refuses to start otherwise; it never invents a series.
const http = require('node:http')
const { readFileSync } = require('node:fs')
const { resolve } = require('node:path')

const DEFAULTS = {
  CLOSEMARK_DEADLINE_CONFIG: 'backend/deadline/fed-series.devnet.live.json',
  CLOSEMARK_MAKER_KEYPAIR: '.keys/maker.json',
  CLOSEMARK_QUOTE_STORE: '.keys/deadline-quotes.sqlite',
  CLOSEMARK_ALLOWED_ORIGIN: '*',
}

function fail(message) {
  console.error(`Deadline service not started: ${message}`)
  process.exitCode = 1
}

async function main() {
  for (const [key, value] of Object.entries(DEFAULTS)) {
    if (!process.env[key]) process.env[key] = value
  }
  const port = Number(process.env.PORT ?? 8787)
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) return fail('PORT must be a valid TCP port')

  let config
  try {
    config = JSON.parse(readFileSync(resolve(process.env.CLOSEMARK_DEADLINE_CONFIG), 'utf8'))
  } catch {
    return fail(`could not read terms at ${process.env.CLOSEMARK_DEADLINE_CONFIG}`)
  }

  const { deadlineHandler, handleNodeRequest } = await import('../../server/deadline-service.mjs')
  const { openMarketHistory, createMarketHistoryHandler, createDevnetSampler } = await import('../../server/market-history.mjs')
  let handler
  try {
    handler = await deadlineHandler()
  } catch (error) {
    return fail(error instanceof Error ? error.message : 'could not connect to devnet')
  }

  // The chart samples the same confirmed devnet reads. Sampling is driven by
  // requests here, so the standalone server does not need the market catalog.
  const historyStore = openMarketHistory(process.env.CLOSEMARK_MARKET_DB ?? '.data/market-history.sqlite')
  const history = createMarketHistoryHandler(
    { store: historyStore, sample: createDevnetSampler() },
    { allowOrigin: process.env.CLOSEMARK_MARKET_HISTORY_ALLOWED_ORIGIN },
  )
  const route = request => (request.url ?? '').startsWith('/api/v1/markets/history') ? history : handler

  const server = http.createServer((request, response) => {
    handleNodeRequest(route(request), request, response).catch(() => {
      if (response.headersSent) return response.destroy()
      response.statusCode = 500
      response.setHeader('content-type', 'application/json; charset=utf-8')
      response.end(JSON.stringify({ error: { code: 'INTERNAL_ERROR', message: 'The service could not complete the request' } }))
    })
  })
  server.listen(port, '127.0.0.1', () => {
    const { schedule } = config
    console.log(`Deadline service on http://127.0.0.1:${port}/api/v1/deadline`)
    console.log(`Market history on http://127.0.0.1:${port}/api/v1/markets/history`)
    console.log(`Series ${config.seriesId} (${config.status}) · maker ${config.execution?.maker}`)
    if (schedule) {
      for (const key of ['cutoff', 'start', 'end', 'refundAfter']) {
        console.log(`  ${key.padEnd(11)} ${new Date(schedule[key] * 1000).toISOString()}`)
      }
    }
  })
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => server.close(() => { historyStore.close(); process.exit(0) }))
  }
}

main().catch(error => fail(error instanceof Error ? error.message : String(error)))
