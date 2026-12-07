// Same-origin JSON-RPC proxy.
//
// The browser needs a Solana RPC, but providers such as OrbitFlare put the
// credential in the URL (`?api_key=...`), so handing that URL to the page would
// publish the key to every visitor. The page calls this route instead and the
// server attaches the credential, which also keeps one rate-limit budget
// instead of one per browser tab.
//
// A misconfigured or unreachable provider must not take the site down, so an
// optional fallback endpoint is tried once before the request fails. Every
// failure is reported through `onFailure` so `/api/health` and the logs can say
// what went wrong without exposing the URL (which carries the key).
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

/** Node's fetch hides the useful part in `cause`; keep the code, drop the URL. */
export function failureCode(error) {
  const codes = []
  const seen = new Set()
  // undici wraps connection errors in an AggregateError whose `errors` hold the
  // real codes (ENOTFOUND, ECONNREFUSED, CERT_*), so walk the whole chain.
  const walk = (value, depth) => {
    if (!value || depth > 4 || seen.has(value)) return
    seen.add(value)
    if (typeof value.code === 'string') codes.push(value.code)
    if (Array.isArray(value.errors)) for (const inner of value.errors) walk(inner, depth + 1)
    if (value.cause) walk(value.cause, depth + 1)
  }
  walk(error, 0)
  // A malformed URL is rejected before any socket opens and carries no code,
  // but its message ("bad port") is still the honest answer. Undici's parse
  // errors embed the URL, which holds the key, so scrub the message first.
  const message = typeof (error?.cause?.message ?? error?.message) === 'string'
    ? (error.cause?.message ?? error.message)
      .replace(/api[_-]?key=\S+/gi, 'api_key=***')
      .replace(/ORBIT-[A-Z0-9-]+/gi, 'ORBIT-***')
      .slice(0, 80)
    : null
  return codes[0] ?? message ?? 'FETCH_FAILED'
}

export function createRpcProxy({
  upstream,
  fallback = null,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  onFailure = () => {},
}) {
  if (!upstream) throw new Error('createRpcProxy requires an upstream URL')
  // A fallback identical to the primary would just double the latency.
  const endpoints = [upstream, ...(fallback && fallback !== upstream ? [fallback] : [])]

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

    for (const [index, endpoint] of endpoints.entries()) {
      const usingFallback = index > 0
      let response
      try {
        response = await fetch(endpoint, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body,
          signal: AbortSignal.timeout(timeoutMs),
        })
      } catch (error) {
        const code = failureCode(error)
        onFailure({ code, usingFallback, willRetry: endpoints.length > index + 1 })
        continue
      }

      const result = await response.text()
      const headers = { 'content-type': response.headers.get('content-type') ?? 'application/json; charset=utf-8' }
      // web3.js reads `retry-after` when its custom fetch sees a 429.
      const retryAfter = response.headers.get('retry-after')
      if (retryAfter) headers['retry-after'] = retryAfter
      if (!usingFallback) onFailure(null)
      return new Response(result, { status: response.status, headers })
    }

    // Deliberately generic: the upstream URL carries the provider credential.
    return json({ error: { code: 'RPC_UNAVAILABLE', message: 'The RPC endpoint did not respond' } }, 502)
  }
}

export { MAX_BODY_BYTES }

/**
 * One `getSlot` against an endpoint, for boot diagnostics. Reports the failure
 * code only — never the URL, which carries the provider key.
 */
export async function probeRpc({ url, timeoutMs = 8000 }) {
  const started = Date.now()
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getSlot' }),
      signal: AbortSignal.timeout(timeoutMs),
    })
    const text = await response.text()
    let slot = null
    try { slot = JSON.parse(text)?.result ?? null } catch { /* not JSON */ }
    return {
      ok: response.ok && typeof slot === 'number',
      status: response.status,
      slot,
      ms: Date.now() - started,
      code: response.ok ? null : `HTTP_${response.status}`,
    }
  } catch (error) {
    return { ok: false, status: 0, slot: null, ms: Date.now() - started, code: failureCode(error) }
  }
}

