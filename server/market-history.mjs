// Confirmed-sample history for the market chart.
//
// A PREDICT pool account holds only its current state, so there is no history
// to fetch. This module records confirmed samples of the pinned devnet pools
// and serves them as a time series. It never invents a point: a gap in the
// samples is a gap on the chart.
import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)

const MAX_LIMIT = 2_000
const DEFAULT_LIMIT = 1_200
const RPC_TIMEOUT_MS = 8_000
const MIN_SAMPLE_INTERVAL_SECONDS = 12
const MAX_SLOTS_PER_POOL = 6_000

export const HISTORY_PATH = '/api/v1/markets/history'

const json = (value, status = 200) => Response.json(value, {
  status,
  headers: { 'cache-control': 'no-store' },
})

function parseAllowedOrigin(value) {
  const configured = value?.trim()
  if (!configured) return null
  let url
  try { url = new URL(configured) } catch { /* Invalid origin. */ }
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.href !== `${url.origin}/`) {
    throw new Error('CLOSEMARK_MARKET_HISTORY_ALLOWED_ORIGIN must be a single HTTP(S) origin without a path, query, fragment, or credentials.')
  }
  return url.origin
}

function isPool(value) {
  if (typeof value !== 'string' || value.length < 32 || value.length > 44) return false
  try {
    const { PublicKey } = require('@solana/web3.js')
    // The default key is not a real pool; reject it explicitly.
    return !new PublicKey(value).equals(PublicKey.default)
  } catch {
    return false
  }
}

/** SQLite-backed store. One row per pool per confirmed block second. */
export function openMarketHistory(path) {
  if (path !== ':memory:') mkdirSync(dirname(resolve(path)), { recursive: true })
  const db = new DatabaseSync(path)
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS market_samples (
      pool TEXT NOT NULL,
      ts INTEGER NOT NULL,
      slot INTEGER NOT NULL,
      price_base_units INTEGER NOT NULL,
      PRIMARY KEY (pool, ts)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS market_samples_pool_ts ON market_samples (pool, ts);
  `)
  const insert = db.prepare(`
    INSERT INTO market_samples (pool, ts, slot, price_base_units) VALUES (?, ?, ?, ?)
    ON CONFLICT (pool, ts) DO UPDATE SET slot = excluded.slot, price_base_units = excluded.price_base_units
  `)
  const select = db.prepare(`
    SELECT ts, slot, price_base_units FROM market_samples
    WHERE pool = ? AND (? IS NULL OR ts >= ?)
    ORDER BY ts DESC LIMIT ?
  `)
  const trim = db.prepare(`
    DELETE FROM market_samples WHERE pool = ? AND ts NOT IN (
      SELECT ts FROM market_samples WHERE pool = ? ORDER BY ts DESC LIMIT ?
    )
  `)
  return {
    save(pool, sample) {
      insert.run(pool, sample.time, sample.slot, sample.priceBaseUnits)
      trim.run(pool, pool, MAX_SLOTS_PER_POOL)
    },
    read(pool, { since = null, limit = DEFAULT_LIMIT } = {}) {
      const rows = select.all(pool, since, since, Math.min(Math.max(limit, 1), MAX_LIMIT))
      return rows.reverse().map(row => ({ t: row.ts, slot: row.slot, p: row.price_base_units }))
    },
    close: () => db.close(),
  }
}

/**
 * GET wrapper. `sample(pool)` must resolve to `{ time, slot, priceBaseUnits }`
 * from a confirmed read. Sampling is throttled per pool, and a failed read is
 * reported as stale data rather than as a fatal request error.
 */
export function createMarketHistoryHandler({
  store,
  sample,
  now = () => Math.floor(Date.now() / 1_000),
  minSampleIntervalSeconds = MIN_SAMPLE_INTERVAL_SECONDS,
}, { allowOrigin } = {}) {
  const allowedOrigin = parseAllowedOrigin(allowOrigin)
  const attempts = new Map()
  const failures = new Map()

  async function collect(pool) {
    const at = now()
    if (at - (attempts.get(pool) ?? 0) < minSampleIntervalSeconds) return false
    attempts.set(pool, at)
    try {
      const value = await sample(pool)
      if (!value || !Number.isSafeInteger(value.time) || !Number.isSafeInteger(value.slot)
        || !Number.isSafeInteger(value.priceBaseUnits) || value.priceBaseUnits < 0 || value.priceBaseUnits > 1_000_000) {
        throw new Error('Incomplete PREDICT sample')
      }
      store.save(pool, value)
      failures.delete(pool)
      return true
    } catch {
      failures.set(pool, 'Could not read a confirmed PREDICT sample. The chart keeps the samples it already has.')
      return false
    }
  }

  async function handler(request) {
    const url = new URL(request.url)
    if (url.pathname !== HISTORY_PATH) return json({ error: { code: 'NOT_FOUND', message: 'Unknown endpoint' } }, 404)
    if (request.method !== 'GET') return json({ error: { code: 'METHOD_NOT_ALLOWED', message: 'Use GET for market history' } }, 405)

    const pool = url.searchParams.get('pool') ?? ''
    if (!isPool(pool)) return json({ error: { code: 'INVALID_POOL', message: 'Expected a PREDICT devnet pool address.' } }, 400)

    const requestedLimit = Number(url.searchParams.get('limit') ?? DEFAULT_LIMIT)
    const limit = Number.isSafeInteger(requestedLimit) ? requestedLimit : DEFAULT_LIMIT
    const sinceParam = url.searchParams.get('since')
    const since = sinceParam !== null && /^\d+$/.test(sinceParam) ? Number(sinceParam) : null

    // A request at most refreshes the series once per interval, and the
    // response reflects the sample it just took. A failed read is reported as
    // a warning over the samples already recorded.
    await collect(pool)
    const samples = store.read(pool, { since, limit })

    return json({
      pool,
      source: 'predict-confirmed-samples',
      sampleIntervalSeconds: minSampleIntervalSeconds,
      samples,
      lastSampledAt: samples.at(-1)?.t ?? null,
      generatedAt: now(),
      warning: failures.get(pool) ?? null,
    })
  }

  if (!allowedOrigin) return handler
  return async request => {
    const response = await handler(request)
    response.headers.append('vary', 'Origin')
    if (request.headers.get('origin') === allowedOrigin) {
      response.headers.set('access-control-allow-origin', allowedOrigin)
    }
    return response
  }
}

/**
 * Reads the pinned pools over the RPC the rest of the backend uses. Only a
 * confirmed, open, devnet PREDICT market yields a sample.
 */
export function createDevnetSampler({ rpcUrl = process.env.CLOSEMARK_DEVNET_RPC_URL ?? 'https://api.devnet.solana.com' } = {}) {
  let ready = null
  async function client() {
    if (!ready) {
      ready = (async () => {
        const { Connection } = require('@solana/web3.js')
        const { assertDevnet, predictReader } = require('../scripts/lib/devnet.cjs')
        const connection = new Connection(rpcUrl, {
          commitment: 'confirmed',
          disableRetryOnRateLimit: true,
          fetch: (input, options) => fetch(input, { ...options, signal: AbortSignal.timeout(RPC_TIMEOUT_MS) }),
        })
        await assertDevnet(connection)
        return predictReader(connection)
      })()
    }
    try {
      return await ready
    } catch (error) {
      ready = null
      throw error
    }
  }

  return async function sample(pool) {
    const { PublicKey } = require('@solana/web3.js')
    const { readPredictMarket } = require('../scripts/lib/devnet.cjs')
    const reader = await client()
    const value = await readPredictMarket(reader, new PublicKey(pool), {})
    if (!value?.open || typeof value.price !== 'number' || !Number.isFinite(value.price)) {
      throw new Error('The PREDICT pool is not open')
    }
    return { time: value.time, slot: value.slot, priceBaseUnits: Math.round(value.price * 1_000_000) }
  }
}

/** Samples a fixed set of pools on an interval. Returns a stop function. */
export function startSampling({ pools, sample, store, intervalMs = 15_000, onError = () => {} }) {
  let stopped = false
  async function pass() {
    for (const pool of pools) {
      if (stopped) return
      try {
        const value = await sample(pool)
        if (value) store.save(pool, value)
      } catch (error) {
        onError(error)
      }
    }
  }
  void pass()
  const timer = setInterval(() => { void pass() }, intervalMs)
  timer.unref?.()
  return () => {
    stopped = true
    clearInterval(timer)
  }
}
