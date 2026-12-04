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

export default defineConfig({
  plugins: [react(), tailwindcss(), newsEndpoint()],
  resolve: {
    alias: {
      '@': process.cwd(),
    },
  },
})
