// Vercel function backing the /feed news page. The browser calls /api/news and
// this handler reads the public RSS feeds server-side (they send no CORS headers).
import { getNews } from '../server/news.mjs'

export default async function handler(request, response) {
  try {
    const payload = await getNews()
    response.setHeader('cache-control', 'public, max-age=0, s-maxage=300, stale-while-revalidate=600')
    response.setHeader('content-type', 'application/json; charset=utf-8')
    response.status(200).send(JSON.stringify(payload))
  } catch (error) {
    response.setHeader('cache-control', 'no-store')
    response.status(502).json({
      error: error instanceof Error ? error.message : 'Could not read the news feeds.',
    })
  }
}
