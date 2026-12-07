// Same-origin JSON-RPC proxy.
//
// The browser needs a Solana RPC, but providers such as OrbitFlare put the
// credential in the URL (`?api_key=...`), so handing that URL to the page would
// publish the key to every visitor. The page calls this route instead and the
// server attaches the credential, which also keeps one rate-limit budget
// instead of one per browser tab.
const MAX_BODY_BYTES = 64 * 1024
const DEFAULT_TIMEOUT_MS = 15_000

function json(value, status = 200, headers = {}) {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...headers,
    },
  })
}

/** A JSON-RPC request is one object or an array of them, each with a method. */
function isRpcShape(value) {
  const one = item => Boolean(item) && typeof item === 'object'
    && !Array.isArray(item) && typeof item.method === 'string'
  return Array.isArray(value) ? value.length > 0 && value.every(one) : one(value)
}

export function createRpcProxy({ upstream, timeoutMs = DEFAULT_TIMEOUT_MS }) {
  if (!upstream) throw new Error('createRpcProxy requires an upstream URL')
  return async function rpcProxy(request) {
    if (request.method !== 'POST') {
      return json({ error: { code: 'METHOD_NOT_ALLOWED', message: 'Use POST for JSON-RPC' } }, 405, {
        allow: 'POST',
      })
    }

    const declared = Number(request.headers.get('content-length') ?? 0)
    if (declared > MAX_BODY_BYTES) {
      return json({ error: { code: 'REQUEST_TOO_LARGE', message: 'RPC requests must be under 64 KB' } }, 413)
    }

    let body
    try {
      body = await request.text()
    } catch {
      return json({ error: { code: 'INVALID_REQUEST', message: 'Could not read the RPC request' } }, 400)
    }
    if (body.length > MAX_BODY_BYTES) {
      return json({ error: { code: 'REQUEST_TOO_LARGE', message: 'RPC requests must be under 64 KB' } }, 413)
    }

    let payload
    try {
      payload = JSON.parse(body)
    } catch {
      return json({ error: { code: 'INVALID_REQUEST', message: 'Expected a JSON-RPC body' } }, 400)
    }
    if (!isRpcShape(payload)) {
      return json({ error: { code: 'INVALID_REQUEST', message: 'Expected a JSON-RPC method call' } }, 400)
    }

    let response
    try {
      response = await fetch(upstream, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body,
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch {
      // Deliberately generic: the upstream URL carries the provider credential.
      return json({ error: { code: 'RPC_UNAVAILABLE', message: 'The RPC endpoint did not respond' } }, 502)
    }

    const result = await response.text()
    const headers = { 'content-type': response.headers.get('content-type') ?? 'application/json; charset=utf-8' }
    // web3.js reads `retry-after` when its custom fetch sees a 429.
    const retryAfter = response.headers.get('retry-after')
    if (retryAfter) headers['retry-after'] = retryAfter
    return new Response(result, { status: response.status, headers })
  }
}

export { MAX_BODY_BYTES }
