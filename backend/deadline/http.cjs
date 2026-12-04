const { DeadlineError } = require('./errors.cjs')

const MAX_BODY_BYTES = 4096

async function readJson(request) {
  try {
    const reader = request.body.getReader()
    const chunks = []
    let length = 0
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      length += value.byteLength
      if (length > MAX_BODY_BYTES) {
        await reader.cancel()
        throw new Error()
      }
      chunks.push(value)
    }
    const payload = JSON.parse(Buffer.concat(chunks, length).toString('utf8'))
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error()
    return payload
  } catch {
    throw new DeadlineError(400, 'INVALID_REQUEST', 'Expected a JSON object within the request size limit')
  }
}

/**
 * `allowOrigin` is set when the browser loads the app from a different origin
 * than the service (for example a tunnel in front of the standalone server).
 * Same-origin mounts leave it null.
 */
function createDeadlineHandler(service, { allowOrigin = null } = {}) {
  const headers = allowOrigin
    ? {
      'cache-control': 'no-store',
      'access-control-allow-origin': allowOrigin,
      'access-control-allow-methods': 'GET, POST, OPTIONS',
      'access-control-allow-headers': 'content-type',
      'access-control-max-age': '600',
      vary: 'origin',
    }
    : { 'cache-control': 'no-store' }
  const json = (value, status = 200) => Response.json(value, { status, headers })

  return async request => {
    const path = new URL(request.url).pathname
    const { method } = request
    if (method === 'OPTIONS') return new Response(null, { status: 204, headers })
    const series = /^\/api\/v1\/deadline\/series\/([a-z0-9-]+)$/.exec(path)
    const fill = /^\/api\/v1\/deadline\/quotes\/([a-z0-9-]+)\/fill$/.exec(path)
    try {
      if (series && method === 'GET') return json(await service.getSeries(series[1]))
      if (path === '/api/v1/deadline/quotes' && method === 'POST') return json(await service.quote(await readJson(request)), 201)
      if (fill && method === 'GET') return json(await service.getFill(fill[1]))
      if (fill && method === 'POST') {
        const result = await service.fill(fill[1], await readJson(request))
        return json(result, result.status === 'pending' ? 202 : 200)
      }
      return json({ error: { code: 'NOT_FOUND', message: 'Unknown endpoint' } }, 404)
    } catch (error) {
      if (error instanceof DeadlineError) return json({ error: { code: error.code, message: error.message } }, error.status)
      return json({ error: { code: 'INTERNAL_ERROR', message: 'The deadline service could not complete the request' } }, 500)
    }
  }
}

module.exports = { createDeadlineHandler }
