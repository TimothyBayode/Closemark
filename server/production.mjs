#!/usr/bin/env node
// Production entry point: serves the built Vite app and every Closemark API
// from one process, so the site and the quote service share an origin.
//
//   npm run build && npm start
//
// Environment:
//   PORT                     platform-provided port (default 8080)
//   HOST                     bind address (default 0.0.0.0)
//   CLOSEMARK_DIST           built asset directory (default ./dist)
//   CLOSEMARK_DEADLINE_CONFIG / CLOSEMARK_MAKER_KEYPAIR[_JSON]
//   CLOSEMARK_QUOTE_STORE    quote SQLite file (default .keys/deadline-quotes.sqlite)
//   CLOSEMARK_MARKET_DB      history SQLite file (default .data/market-history.sqlite)
//   CLOSEMARK_DEVNET_RPC_URL RPC used by the service, the sampler and (via
//                            /api/rpc) the browser; keeps the credential off
//                            the page
//   CLOSEMARK_SOLANA_RPC_URL optional public RPC the browser may call directly;
//                            takes precedence over the /api/rpc proxy//   CLOSEMARK_SAMPLE_POOLS   comma-separated pools; defaults to the catalog
//   CLOSEMARK_ALLOWED_ORIGIN origin allowed to call the deadline API from a
//                            different site; unset for same-origin only
//
// Without a maker key the deadline API stays in its honest draft state: series
// terms are readable, quotes are refused. It never simulates a fill here.
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { createGzip } from 'node:zlib'
import { createServer } from 'node:http'
import { dirname, extname, join, normalize, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { toWebRequest } from './node-request.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..')
const DIST = resolve(process.env.CLOSEMARK_DIST ?? join(ROOT, 'dist'))
const PORT = Number(process.env.PORT ?? 8080)
const HOST = process.env.HOST ?? '0.0.0.0'
const STARTED_AT = Date.now()

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.map': 'application/json; charset=utf-8',
}

const COMPRESSIBLE = new Set(['.html', '.js', '.mjs', '.css', '.json', '.svg', '.txt', '.webmanifest', '.map'])

const securityHeaders = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'x-frame-options': 'DENY',
}

function jsonResponse(value, status = 200, headers = {}) {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...securityHeaders,
      ...headers,
    },
  })
}

/** Fixed-window limiter keyed by caller address; keeps one process of state. */
function createLimiter({ windowMs, max }) {
  const windows = new Map()
  return function allow(key, now = Date.now()) {
    if (windows.size > 4096) {
      for (const [entry, window] of windows) {
        if (now - window.start >= windowMs) windows.delete(entry)
      }
    }
    const current = windows.get(key)
    if (!current || now - current.start >= windowMs) {
      windows.set(key, { start: now, count: 1 })
      return true
    }
    current.count += 1
    if (current.count <= max) return true
    return Math.max(1, Math.ceil((current.start + windowMs - now) / 1000))
  }
}

function headerValue(request, name) {
  const headers = request.headers
  if (typeof headers?.get === 'function') return headers.get(name) ?? undefined
  return headers?.[name.toLowerCase()] ?? undefined
}

function clientAddress(request) {
  const forwarded = headerValue(request, 'x-forwarded-for')
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim()
    if (first) return first
  }
  return headerValue(request, 'x-real-ip')?.trim() || 'unknown'
}

/** A requirement that fails loudly at boot instead of at the first request. */
function assertRuntime() {
  const major = Number(process.versions.node.split('.')[0])
  if (major < 22) throw new Error(`Node 22 or newer is required (running ${process.versions.node})`)
  if (!existsSync(join(DIST, 'index.html'))) {
    throw new Error(`No built site at ${DIST}. Run "npm run build" first, or set CLOSEMARK_DIST.`)
  }
}

function ensureParent(path) {
  if (!path || path === ':memory:') return
  mkdirSync(dirname(resolve(path)), { recursive: true })
}

// Store paths are created before the deadline service opens them.
ensureParent(process.env.CLOSEMARK_QUOTE_STORE ?? join(ROOT, '.keys', 'deadline-quotes.sqlite'))
ensureParent(process.env.CLOSEMARK_MARKET_DB ?? join(ROOT, '.data', 'market-history.sqlite'))

// A provider endpoint that cannot be reached must not take prices down with
// it, so the proxy retries once against the public devnet RPC unless disabled.
const PUBLIC_DEVNET_RPC = 'https://api.devnet.solana.com'
const rpcHealth = { lastError: null, lastErrorAt: null, lastOkAt: null, fallback: false }
let lastRpcLog = 0

let rpcProxy = null       // created on first /api/rpc request
let deadline = null      // { handler } once configured
let deadlineState = 'draft'
let deadlineError = null
let deadlineDraft = null // lazily imported draft module
let history = null
let stopSampling = null
let samplingPools = []
let historyStore = null
let lastHistoryError = 0

async function deadlineRoute(request) {
  const { deadlineConfigured, deadlineHandler } = await import('./deadline-service.mjs')
  if (deadlineConfigured()) {
    try {
      deadline ??= await deadlineHandler()
      deadlineState = 'live'
      deadlineError = null
      return deadline(request)
    } catch (error) {
      deadlineState = 'unavailable'
      deadlineError = error instanceof Error ? error.message : 'The deadline service is not reachable.'
      return jsonResponse({
        error: { code: 'SERVICE_UNAVAILABLE', message: deadlineError },
      }, 503)
    }
  }
  deadlineState = 'draft'

  // Honest fallback: real draft terms, no quotes and no fills.
  const url = new URL(request.url)
  const series = /^\/api\/v1\/deadline\/series\/([a-z0-9-]+)$/.exec(url.pathname)
  if (series && request.method === 'GET') {
    deadlineDraft ??= await import('./deadline-draft.mjs')
    const document = deadlineDraft.draftSeries(series[1])
    if (!document) return jsonResponse({ error: { code: 'SERIES_NOT_FOUND', message: 'Unknown deadline series.' } }, 404)
    return jsonResponse(document)
  }
  if (url.pathname.startsWith('/api/v1/deadline/positions')) {
    return jsonResponse({
      error: { code: 'POSITIONS_UNAVAILABLE', message: 'This deployment does not publish positions or claims.' },
    }, 501)
  }
  return jsonResponse({
    error: { code: 'SERIES_NOT_OPEN', message: 'This deployment does not issue deadline quotes right now.' },
  }, 409)
}

async function historyRoute(request) {
  if (!history) {
    const { openMarketHistory, createMarketHistoryHandler, createDevnetSampler } = await import('./market-history.mjs')
    historyStore = openMarketHistory(process.env.CLOSEMARK_MARKET_DB ?? join(ROOT, '.data', 'market-history.sqlite'))
    history = createMarketHistoryHandler(
      { store: historyStore, sample: createDevnetSampler() },
      { allowOrigin: process.env.CLOSEMARK_MARKET_HISTORY_ALLOWED_ORIGIN },
    )
  }
  return history(request)
}

async function newsRoute(request) {
  if (request.method !== 'GET') return jsonResponse({ error: { code: 'METHOD_NOT_ALLOWED', message: 'Use GET for news' } }, 405)
  try {
    const { getNews } = await import('./news.mjs')
    const payload = await getNews()
    return jsonResponse(payload, 200, { 'cache-control': 'public, max-age=0, s-maxage=300, stale-while-revalidate=600' })
  } catch (error) {
    return jsonResponse({ error: error instanceof Error ? error.message : 'News unavailable.' }, 502)
  }
}

function healthRoute() {
  const config = process.env.CLOSEMARK_DEADLINE_CONFIG
  let terms = null
  if (config && existsSync(config)) {
    try {
      terms = JSON.parse(readFileSync(config, 'utf8'))
    } catch {
      terms = null
    }
  }
  const keypair = Boolean(process.env.CLOSEMARK_MAKER_KEYPAIR_JSON || process.env.CLOSEMARK_MAKER_KEYPAIR)
  const configured = Boolean(config && keypair)
  // Liveness only: a devnet RPC outage must not make the host restart the
  // container. Readiness is in the body (`deadline.state`, `ok`).
  return jsonResponse({
    ok: deadlineState !== 'unavailable',
    service: 'closemark',
    cluster: terms?.cluster ?? 'devnet',
    deadline: {
      state: configured ? deadlineState : 'draft',
      seriesId: terms?.seriesId ?? null,
      maker: terms?.execution?.maker ?? null,
      configured,
      error: deadlineState === 'unavailable' ? deadlineError : null,
    },
    history: { samplingPools: samplingPools.length, store: Boolean(historyStore) },
    rpc: {
      configured: Boolean(process.env.CLOSEMARK_DEVNET_RPC_URL?.trim()),
      browser: process.env.CLOSEMARK_DEVNET_RPC_URL?.trim() ? 'proxy' : 'public',
      lastError: rpcHealth.lastError,
      lastErrorAt: rpcHealth.lastErrorAt ? new Date(rpcHealth.lastErrorAt).toISOString() : null,
      lastOkAt: rpcHealth.lastOkAt ? new Date(rpcHealth.lastOkAt).toISOString() : null,
      fallback: rpcHealth.fallback,
    },
    uptimeSeconds: Math.floor((Date.now() - STARTED_AT) / 1000),
  }, 200, { 'cache-control': 'no-store' })
}

const postLimiter = createLimiter({ windowMs: 60_000, max: 30 })
const readLimiter = createLimiter({ windowMs: 60_000, max: 120 })
// The browser talks JSON-RPC through /api/rpc, so this budget covers one
// wallet's page load. Providers meter per second, so keep the window short.
const rpcLimiter = createLimiter({ windowMs: 10_000, max: 40 })

async function route(request) {
  const url = new URL(request.url, 'http://localhost')
  const path = url.pathname
  const address = clientAddress(request)
  const apiRequest = () => toWebRequest(request)

  if (path === '/api/health') return healthRoute()
  if (path === '/api/news') {
    const wait = readLimiter(`news:${address}`)
    if (wait !== true) return rateLimited(wait)
    return newsRoute(apiRequest())
  }

  if (path.startsWith('/api/v1/deadline')) {
    const wait = request.method === 'POST'
      ? postLimiter(`deadline:post:${address}`)
      : readLimiter(`deadline:get:${address}`)
    if (wait !== true) return rateLimited(wait)
    return deadlineRoute(apiRequest())
  }

  if (path === '/api/v1/markets/history') {
    const wait = readLimiter(`history:${address}`)
    if (wait !== true) return rateLimited(wait)
    return historyRoute(apiRequest())
  }

  if (path === '/api/rpc/diag') {
    // One request answers "can this container reach the provider?" without
    // exposing the endpoint, which carries the key.
    const wait = readLimiter(`rpcdiag:${address}`)
    if (wait !== true) return rateLimited(wait)
    const upstream = process.env.CLOSEMARK_DEVNET_RPC_URL?.trim()
    if (!upstream) {
      return jsonResponse({ configured: false, error: 'CLOSEMARK_DEVNET_RPC_URL is not set; using the public RPC' })
    }
    const { probeRpc } = await import('./rpc-proxy.mjs')
    const probe = await probeRpc({ url: upstream })
    rpcHealth.lastError = probe.ok ? null : probe.code
    if (probe.ok) rpcHealth.lastOkAt = Date.now()
    return jsonResponse({ configured: true, ...probe })
  }

  if (path === '/api/rpc') {
    const wait = rpcLimiter(`rpc:${address}`)
    if (wait !== true) return rateLimited(wait)
    const upstream = process.env.CLOSEMARK_DEVNET_RPC_URL?.trim()
    if (!upstream) {
      return jsonResponse({
        error: { code: 'RPC_UNAVAILABLE', message: 'This deployment has no server RPC configured' },
      }, 503)
    }
    rpcProxy ??= (await import('./rpc-proxy.mjs')).createRpcProxy({
      upstream,
      fallback: process.env.CLOSEMARK_RPC_FALLBACK === '0' ? null : PUBLIC_DEVNET_RPC,
      onFailure(event) {
        if (!event) {
          rpcHealth.lastOkAt = Date.now()
          rpcHealth.fallback = false
          return
        }
        rpcHealth.lastError = event.code
        rpcHealth.lastErrorAt = Date.now()
        rpcHealth.fallback = event.usingFallback
        const now = Date.now()
        if (now - lastRpcLog < 60_000) return
        lastRpcLog = now
        // The code is the useful part: ENOTFOUND, CERT_HAS_EXPIRED,
        // UND_ERR_CONNECT_TIMEOUT. The URL is never printed.
        console.warn(`[rpc] upstream failed (${event.code})`
          + (event.usingFallback ? '; serving from the public devnet RPC' : ''))
      },
    })
    return rpcProxy(apiRequest())
  }

  if (path === '/runtime-config.js') {
    // Served before the bundle runs. Never put a provider credential here: the
    // page can fall back to the same-origin /api/rpc proxy instead, which keeps
    // the key on the server.
    const config = {}
    const publicRpc = process.env.CLOSEMARK_SOLANA_RPC_URL?.trim()
    if (publicRpc) config.solanaRpcUrl = publicRpc
    else if (process.env.CLOSEMARK_DEVNET_RPC_URL?.trim()) config.solanaRpcProxy = '/api/rpc'
    return Promise.resolve(new Response(`window.__CLOSEMARK_CONFIG__ = ${JSON.stringify(config)}\n`, {
      status: 200,
      headers: {
        'content-type': 'text/javascript; charset=utf-8',
        'cache-control': 'no-store',
        ...securityHeaders,
      },
    }))
  }

  if (path.startsWith('/api/')) {
    return jsonResponse({ error: { code: 'NOT_FOUND', message: 'Unknown endpoint' } }, 404)
  }
  return null
}

function rateLimited(retryAfter) {
  return jsonResponse({
    error: { code: 'RATE_LIMITED', message: 'Too many requests; try again shortly.' },
  }, 429, { 'retry-after': String(retryAfter) })
}

function resolveStatic(pathname) {
  const decoded = decodeURIComponent(pathname)
  const candidate = resolve(DIST, `.${normalize(decoded)}`)
  if (candidate !== DIST && !candidate.startsWith(DIST + sep)) return null
  return candidate
}

function cacheControl(pathname) {
  if (pathname === '/' || pathname.endsWith('.html')) return 'no-cache'
  if (pathname.startsWith('/assets/')) return 'public, max-age=31536000, immutable'
  return 'public, max-age=86400'
}

function sendFile(request, response, file, pathname) {
  const extension = extname(file).toLowerCase()
  const type = MIME[extension] ?? 'application/octet-stream'
  const size = statSync(file).size
  const acceptsGzip = /\bgzip\b/.test(request.headers['accept-encoding'] ?? '')
  const compress = acceptsGzip && COMPRESSIBLE.has(extension) && size > 1024

  response.statusCode = 200
  response.setHeader('content-type', type)
  response.setHeader('cache-control', cacheControl(pathname))
  for (const [key, value] of Object.entries(securityHeaders)) response.setHeader(key, value)
  if (compress) {
    response.setHeader('content-encoding', 'gzip')
    response.setHeader('vary', 'Accept-Encoding')
  } else {
    response.setHeader('content-length', String(size))
  }

  if (request.method === 'HEAD') return response.end()
  const stream = createReadStream(file)
  stream.on('error', () => response.destroy())
  if (compress) stream.pipe(createGzip()).pipe(response)
  else stream.pipe(response)
}

function serveStatic(request, response, pathname) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.statusCode = 405
    response.setHeader('allow', 'GET, HEAD')
    return response.end()
  }

  const file = resolveStatic(pathname)
  if (file && existsSync(file) && statSync(file).isFile()) return sendFile(request, response, file, pathname)

  // Missing hashed assets are real 404s; everything else is the SPA entry.
  if (pathname.startsWith('/assets/') || pathname.includes('.')) {
    response.statusCode = 404
    response.setHeader('content-type', 'text/plain; charset=utf-8')
    return response.end('Not found')
  }

  const index = join(DIST, 'index.html')
  if (!existsSync(index)) {
    response.statusCode = 503
    response.setHeader('content-type', 'text/plain; charset=utf-8')
    return response.end('The site is not built yet.')
  }
  return sendFile(request, response, index, '/index.html')
}

async function catalogPools() {
  const configured = process.env.CLOSEMARK_SAMPLE_POOLS
  if (configured) return configured.split(',').map(value => value.trim()).filter(Boolean)
  try {
    const catalog = await import(join(ROOT, 'lib', 'market-catalog.ts'))
    return [...new Set(catalog.MARKET_CATALOG.map(item => item.address))]
  } catch {
    return []
  }
}

async function startSampler() {
  if (process.env.CLOSEMARK_MARKET_SAMPLER === '0') return
  const pools = await catalogPools()
  if (!pools.length) {
    console.warn('[market-history] no pools to sample; set CLOSEMARK_SAMPLE_POOLS to record chart history')
    return
  }
  const { createDevnetSampler, openMarketHistory, startSampling } = await import('./market-history.mjs')
  historyStore ??= openMarketHistory(process.env.CLOSEMARK_MARKET_DB ?? join(ROOT, '.data', 'market-history.sqlite'))
  samplingPools = pools
  stopSampling = startSampling({
    pools,
    sample: createDevnetSampler(),
    store: historyStore,
    onError(error) {
      const now = Date.now()
      if (now - lastHistoryError < 60_000) return
      lastHistoryError = now
      console.warn('[market-history] sample failed:', error instanceof Error ? error.message : error)
    },
  })
}

async function main() {
  assertRuntime()

  const server = createServer((request, response) => {
    route(request).then(result => {
      if (!result) return serveStatic(request, response, new URL(request.url, 'http://localhost').pathname)
      response.statusCode = result.status
      result.headers.forEach((value, key) => response.setHeader(key, value))
      result.arrayBuffer().then(body => response.end(Buffer.from(body)), () => response.destroy())
    }).catch(error => {
      console.error('[server] request failed:', error)
      if (response.headersSent) return response.destroy()
      response.statusCode = 500
      response.setHeader('content-type', 'application/json; charset=utf-8')
      response.end(JSON.stringify({ error: { code: 'INTERNAL_ERROR', message: 'The service could not complete the request' } }))
    })
  })

  server.listen(PORT, HOST, async () => {
    console.log(`Closemark on http://${HOST}:${PORT}`)
    console.log(`  site      ${DIST}`)
    console.log(`  deadline  ${process.env.CLOSEMARK_DEADLINE_CONFIG ?? 'draft (no terms configured)'}`)
    try {
      const { deadlineConfigured, deadlineHandler } = await import('./deadline-service.mjs')
      if (deadlineConfigured()) {
        deadlineState = 'starting'
        try {
          deadline ??= await deadlineHandler()
          deadlineState = 'live'
          console.log(`  maker     ${process.env.CLOSEMARK_MAKER_KEYPAIR_JSON ? 'from environment' : process.env.CLOSEMARK_MAKER_KEYPAIR}`)
        } catch (error) {
          deadlineState = 'unavailable'
          deadlineError = error instanceof Error ? error.message : 'The deadline service is not reachable.'
          console.error(`[deadline] not started: ${deadlineError}`)
        }
      }
    } catch (error) {
      deadlineState = 'unavailable'
      deadlineError = error instanceof Error ? error.message : String(error)
    }
    const providerRpc = process.env.CLOSEMARK_DEVNET_RPC_URL?.trim()
    if (providerRpc) {
      const { probeRpc } = await import('./rpc-proxy.mjs')
      const probe = await probeRpc({ url: providerRpc })
      if (probe.ok) {
        rpcHealth.lastOkAt = Date.now()
        console.log(`  rpc       ${probe.slot} (getSlot in ${probe.ms} ms)`)
      } else {
        rpcHealth.lastError = probe.code
        rpcHealth.lastErrorAt = Date.now()
        console.error(`  rpc       unreachable: ${probe.code}. Check CLOSEMARK_DEVNET_RPC_URL;`
          + ' browsers fall back to the public devnet RPC until it works.')
      }
    }
    try {
      await startSampler()
    } catch (error) {
      console.warn('[market-history] sampler did not start:', error instanceof Error ? error.message : error)
    }
  })

  let closing = false
  const shutdown = signal => {
    if (closing) return
    closing = true
    console.log(`Received ${signal}; shutting down`)
    stopSampling?.()
    server.close(() => {
      try { historyStore?.close() } catch { /* already closed */ }
      process.exit(0)
    })
    setTimeout(() => process.exit(1), 10_000).unref()
  }
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => shutdown(signal))
}

main().catch(error => {
  console.error(`[server] could not start: ${error instanceof Error ? error.message : error}`)
  process.exit(1)
})
