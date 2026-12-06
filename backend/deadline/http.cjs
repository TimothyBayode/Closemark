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
 * Only the existing live mount uses CORS. The wallet pilot must keep its
 * trusted-proxy and same-origin admission checks on all requests.
 */
function createDeadlineHandler(service, { admission, allowOrigin = null } = {}) {
  if (admission && allowOrigin) throw new TypeError('Wallet admission requires a same-origin mount without CORS')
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

  return async (request, clientIp) => {
    const path = new URL(request.url).pathname
    const { method } = request
    if (!admission && method === 'OPTIONS') return new Response(null, { status: 204, headers })
    const series = /^\/api\/v1\/deadline\/series\/([a-z0-9-]+)$/.exec(path)
    const fill = /^\/api\/v1\/deadline\/quotes\/([a-z0-9-]+)\/fill$/.exec(path)
    const closeFill = /^\/api\/v1\/deadline\/close-quotes\/([a-z0-9-]+)\/fill$/.exec(path)
    const position = /^\/api\/v1\/deadline\/positions\/([1-9A-HJ-NP-Za-km-z]{32,44})(?:\/(evidence|claim-transaction|refund-transaction))?$/.exec(path)
    try {
      admission?.checkRequest(request, clientIp)
      if (admission && method === 'POST') {
        if (path === '/api/v1/deadline/auth/challenge') return json(admission.challenge(await readJson(request), clientIp), 201)
        if (path === '/api/v1/deadline/auth/session') return json(admission.session(await readJson(request), clientIp), 201)
      }
      if (series && method === 'GET') return json(await service.getSeries(series[1]))
      if (path === '/api/v1/deadline/positions' && method === 'GET') {
        const { searchParams } = new URL(request.url)
        if (!service.listPositions) return json({ error: { code: 'POSITIONS_UNAVAILABLE', message: 'The service does not publish positions yet' } }, 501)
        return json(await service.listPositions({ trader: searchParams.get('trader'), seriesId: searchParams.get('seriesId') }))
      }
      if (path === '/api/v1/deadline/quotes' && method === 'POST') {
        const trader = admission?.wallet(request)
        const body = await readJson(request)
        admission?.checkQuote(trader, body.trader, clientIp)
        return json(await service.quote(body), 201)
      }
      if (fill && method === 'GET') return json(await service.getFill(fill[1], admission?.wallet(request)))
      if (fill && method === 'POST') {
        const trader = admission?.wallet(request)
        const result = await service.fill(fill[1], await readJson(request), trader)
        return json(result, result.status === 'pending' ? 202 : 200)
      }
      if ((path === '/api/v1/deadline/close-quotes' || closeFill)
          && (!service.closeQuote || !service.closeFill || !service.getCloseFill)) {
        return json({ error: { code: 'CLOSE_UNAVAILABLE', message: 'This mount does not support early close' } }, 501)
      }
      if (path === '/api/v1/deadline/close-quotes' && method === 'POST') {
        const trader = admission?.wallet(request)
        const body = await readJson(request)
        admission?.checkQuote(trader, body.trader, clientIp)
        return json(await service.closeQuote(body), 201)
      }
      if (closeFill && method === 'GET') return json(await service.getCloseFill(closeFill[1], admission?.wallet(request)))
      if (closeFill && method === 'POST') {
        const trader = admission?.wallet(request)
        const result = await service.closeFill(closeFill[1], await readJson(request), trader)
        return json(result, result.status === 'pending' ? 202 : 200)
      }
      if (position) {
        const [, key, action] = position
        if (method === 'GET' && !action) return json(await service.getPosition(key))
        if (method === 'GET' && action === 'evidence') return json(await service.getEvidence(key))
        if (method === 'POST' && (action === 'claim-transaction' || action === 'refund-transaction')) {
          const sessionWallet = admission?.wallet(request)
          const { wallet } = await readJson(request)
          if (sessionWallet && wallet !== sessionWallet) {
            throw new DeadlineError(403, 'WALLET_MISMATCH', 'Use the signed-in wallet to prepare the transaction')
          }
          return json(await service.preparePositionAction(key, action === 'claim-transaction' ? 'claim' : 'refund', wallet))
        }
      }
      return json({ error: { code: 'NOT_FOUND', message: 'Unknown endpoint' } }, 404)
    } catch (error) {
      if (error instanceof DeadlineError) return json({ error: { code: error.code, message: error.message } }, error.status)
      return json({ error: { code: 'INTERNAL_ERROR', message: 'The deadline service could not complete the request' } }, 500)
    }
  }
}

module.exports = { createDeadlineHandler, MAX_BODY_BYTES }
