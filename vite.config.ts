import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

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
 * Only the series document is answered, and only with the real draft config, so
 * the frontend exercises the live branch without inventing a quote. Fills and
 * quotes stay refused until the backend service is mounted in production.
 */
function deadlineEndpoint(): Plugin {
  return {
    name: 'closemark-deadline-endpoint',
    configureServer(server) {
      server.middlewares.use('/api/v1/deadline', async (request, response) => {
        const url = new URL(request.url ?? '/', 'http://localhost')
        const series = /^\/series\/([a-z0-9-]+)$/.exec(url.pathname)
        const send = (status: number, body: unknown) => {
          response.statusCode = status
          response.setHeader('content-type', 'application/json; charset=utf-8')
          response.setHeader('cache-control', 'no-store')
          response.end(JSON.stringify(body))
        }
        if (series && request.method === 'GET') {
          const { draftSeries } = await import('./server/deadline-draft.mjs')
          const document = draftSeries(series[1])
          if (!document) return send(404, { error: { code: 'SERIES_NOT_FOUND', message: 'Unknown deadline series.' } })
          return send(200, document)
        }
        if (url.pathname.startsWith('/positions')) {
          return send(501, {
            error: {
              code: 'POSITIONS_UNAVAILABLE',
              message: 'The dev server does not publish positions or claims. Mount the backend service.',
            },
          })
        }
        return send(409, { error: { code: 'SERIES_NOT_OPEN', message: 'The dev server does not issue deadline quotes. Mount the backend service.' } })
      })
    },
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss(), newsEndpoint(), deadlineEndpoint()],
  resolve: {
    alias: {
      '@': process.cwd(),
    },
  },
})
