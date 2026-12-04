import { defineConfig, loadEnv, type Plugin } from 'vite'
import { existsSync } from 'node:fs'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

/** Local live terms and the maker key they name, used when nothing is configured. */
const LOCAL_LIVE_TERMS = 'backend/deadline/fed-series.devnet.live.json'
const LOCAL_MAKER_KEYPAIR = '.keys/maker.json'

/**
 * Serves `/api/news` while running `vite dev` (and `vite preview`) so the feed
 * page can read live headlines without CORS. In production the same handler is
 * exposed as a serverless function in api/news.mjs.
 */
function newsEndpoint(): Plugin {
  return {
    name: 'closemark-news-endpoint',
    configureServer(server) {
      server.middlewares.use('/api/news', async (_request, response) => {
        try {
          const { getNews } = await import('./server/news.mjs')
          const payload = await getNews()
          response.statusCode = 200
          response.setHeader('content-type', 'application/json; charset=utf-8')
          response.setHeader('cache-control', 'no-store')
          response.end(JSON.stringify(payload))
        } catch (error) {
          response.statusCode = 502
          response.setHeader('content-type', 'application/json; charset=utf-8')
          response.end(JSON.stringify({ error: error instanceof Error ? error.message : 'News unavailable.' }))
        }
      })
    },
  }
}

/**
 * Serves `/api/v1/deadline` while running `vite dev` (and `vite preview`).
 *
 * With `CLOSEMARK_DEADLINE_CONFIG` and `CLOSEMARK_MAKER_KEYPAIR` set, it mounts
 * the real quote service, so the page reads and trades the series the terms
 * file describes. A checkout that also has the local live terms and maker key
 * mounts them automatically; set `CLOSEMARK_DISABLE_LIVE_SERIES=1` to opt out.
 * With neither, it answers the real draft config only: quotes stay refused and
 * fills are unavailable. Nothing here invents a fill.
 */
function deadlineEndpoint(): Plugin {
  return {
    name: 'closemark-deadline-endpoint',
    configureServer(server) {
      if (!process.env.CLOSEMARK_DEADLINE_CONFIG && !process.env.CLOSEMARK_MAKER_KEYPAIR
        && process.env.CLOSEMARK_DISABLE_LIVE_SERIES !== '1'
        && existsSync(LOCAL_LIVE_TERMS) && existsSync(LOCAL_MAKER_KEYPAIR)) {
        process.env.CLOSEMARK_DEADLINE_CONFIG = LOCAL_LIVE_TERMS
        process.env.CLOSEMARK_MAKER_KEYPAIR = LOCAL_MAKER_KEYPAIR
        server.config.logger.info(`  deadline: mounting the local live series ${LOCAL_LIVE_TERMS} (set CLOSEMARK_DISABLE_LIVE_SERIES=1 to stay on the draft)`, { timestamp: true })
      }

      server.middlewares.use(async (request, response, next) => {
        const url = new URL(request.url ?? '/', 'http://localhost')
        if (!url.pathname.startsWith('/api/v1/deadline')) return next()
        const send = (status: number, body: unknown) => {
          response.statusCode = status
          response.setHeader('content-type', 'application/json; charset=utf-8')
          response.setHeader('cache-control', 'no-store')
          response.end(JSON.stringify(body))
        }

        const { deadlineConfigured, deadlineHandler, handleNodeRequest } = await import('./server/deadline-service.mjs')
        if (deadlineConfigured()) {
          try {
            await handleNodeRequest(await deadlineHandler(), request, response)
          } catch (error) {
            send(503, {
              error: {
                code: 'SERVICE_UNAVAILABLE',
                message: error instanceof Error ? error.message : 'The deadline service is not reachable.',
              },
            })
          }
          return
        }

        const series = /^\/api\/v1\/deadline\/series\/([a-z0-9-]+)$/.exec(url.pathname)
        if (series && request.method === 'GET') {
          const { draftSeries } = await import('./server/deadline-draft.mjs')
          const document = draftSeries(series[1])
          if (!document) return send(404, { error: { code: 'SERIES_NOT_FOUND', message: 'Unknown deadline series.' } })
          return send(200, document)
        }
        if (url.pathname.startsWith('/api/v1/deadline/positions')) {
          return send(501, {
            error: {
              code: 'POSITIONS_UNAVAILABLE',
              message: 'The dev server does not publish positions or claims. Mount the backend service.',
            },
          })
        }
        return send(409, { error: { code: 'SERIES_NOT_OPEN', message: 'The dev server does not issue deadline quotes. Set CLOSEMARK_DEADLINE_CONFIG and CLOSEMARK_MAKER_KEYPAIR.' } })
      })
    },
  }
}

/**
 * Serves `/api/v1/markets/history` in dev and preview: confirmed PREDICT
 * samples recorded while the dev server runs. A PREDICT pool has no history
 * endpoint of its own, so the sampler starts a background pass over the
 * catalog pools and records what it reads.
 */
function marketHistoryEndpoint(): Plugin {
  return {
    name: 'closemark-market-history',
    configureServer(server) {
      let ready: Promise<{ handler: (request: Request) => Promise<Response> }> | null = null

      const load = () => {
        ready ??= (async () => {
          const { openMarketHistory, createMarketHistoryHandler, createDevnetSampler, startSampling } =
            await import('./server/market-history.mjs')
          const store = openMarketHistory(process.env.CLOSEMARK_MARKET_DB ?? '.data/market-history.sqlite')
          const sample = createDevnetSampler()
          const handler = createMarketHistoryHandler({ store, sample })
          let stop: (() => void) | null = null
          if (process.env.CLOSEMARK_MARKET_SAMPLER !== '0') {
            try {
              const catalog = await server.ssrLoadModule('/lib/market-catalog.ts') as {
                MARKET_CATALOG: { address: string }[]
              }
              const pools = [...new Set(catalog.MARKET_CATALOG.map(item => item.address))]
              stop = startSampling({ pools, sample, store })
            } catch {
              // Without the catalog the on-demand sampler still serves chart requests.
            }
          }
          server.httpServer?.once('close', () => {
            stop?.()
            store.close()
          })
          return { handler }
        })()
        return ready
      }

      server.middlewares.use(async (request, response, next) => {
        const url = new URL(request.url ?? '/', 'http://localhost')
        if (url.pathname !== '/api/v1/markets/history') return next()
        try {
          const { handler } = await load()
          const { handleNodeRequest } = await import('./server/node-request.mjs')
          await handleNodeRequest(handler, request, response)
        } catch (error) {
          response.statusCode = 503
          response.setHeader('content-type', 'application/json; charset=utf-8')
          response.end(JSON.stringify({
            error: {
              code: 'HISTORY_UNAVAILABLE',
              message: error instanceof Error ? error.message : 'The market history store is unavailable.',
            },
          }))
        }
      })
    },
  }
}

export default defineConfig(({ mode }) => {
  // Vite only puts VITE_ vars on `import.meta.env`. The dev middleware reads
  // process.env, so copy the server-side CLOSEMARK_ settings from .env files.
  for (const [key, value] of Object.entries(loadEnv(mode, process.cwd(), 'CLOSEMARK_'))) {
    if (process.env[key] === undefined) process.env[key] = value
  }

  return {
    plugins: [react(), tailwindcss(), newsEndpoint(), deadlineEndpoint(), marketHistoryEndpoint()],
    resolve: {
      alias: {
        '@': process.cwd(),
      },
    },
  }
})
