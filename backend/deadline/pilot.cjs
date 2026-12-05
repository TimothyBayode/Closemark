const { createHash, timingSafeEqual } = require('node:crypto')
const { once } = require('node:events')
const { lstat, readFile, realpath, stat } = require('node:fs/promises')
const { createServer } = require('node:http')
const { isIP } = require('node:net')
const { basename, dirname, join, resolve, sep } = require('node:path')
const { parseArgs } = require('node:util')
const { loadKeypair } = require('../../scripts/lib/devnet.cjs')
const { createAdmission } = require('./admission.cjs')
const { createDevnetExecutor } = require('./devnet-chain.cjs')
const { createDeadlineHandler, MAX_BODY_BYTES } = require('./http.cjs')
const { readProofFile } = require('./observations.cjs')
const { loadApprovedSeries } = require('./series.cjs')
const { createDeadlineService } = require('./service.cjs')
const { openQuoteStore } = require('./store.cjs')

const HOST = '127.0.0.1'
const MAX_IN_FLIGHT = 4
const digest = value => createHash('sha256').update(value).digest()
const validToken = value => typeof value === 'string' && /^[A-Za-z0-9_-]{32,128}$/.test(value)

class PilotError extends Error {}

async function requestBody(req) {
  if (Number(req.headers['content-length']) > MAX_BODY_BYTES) return null
  const chunks = []
  let bytes = 0
  // Let the listener send a JSON error before closing an oversized request.
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length
    if (bytes > MAX_BODY_BYTES) return null
    chunks.push(chunk)
  }
  return Buffer.concat(chunks, bytes)
}

async function listenPilot(service, { token, port, admission }) {
  if (!validToken(token)) throw new PilotError('Set CLOSEMARK_DEADLINE_PILOT_TOKEN to a private, random URL-safe token of 32–128 characters')
  const handler = createDeadlineHandler(service, { admission })
  const auth = digest(admission ? token : `Bearer ${token}`)
  let inFlight = 0
  const server = createServer({ requestTimeout: 15_000, headersTimeout: 5_000, connectionsCheckingInterval: 1_000 }, async (req, res) => {
    const reject = (status, code, message) => {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', connection: 'close' })
      res.end(JSON.stringify({ error: { code, message } }))
    }
    const credential = admission ? req.headers['x-closemark-proxy-token'] : req.headers.authorization
    if (typeof credential !== 'string' || !timingSafeEqual(digest(credential), auth)) {
      return reject(401, 'UNAUTHORIZED', 'Pilot or trusted proxy access is required')
    }
    let clientIp
    if (admission) {
      const rawIp = req.headers['x-closemark-client-ip']
      const family = typeof rawIp === 'string' && !rawIp.includes('%') ? isIP(rawIp) : 0
      if (!family) return reject(403, 'PROXY_REQUIRED', 'The public route requires a trusted client IP')
      clientIp = family === 6 ? new URL(`http://[${rawIp}]/`).hostname.slice(1, -1) : rawIp
    }
    if (!req.url?.startsWith('/') || !['GET', 'POST'].includes(req.method)) return reject(400, 'INVALID_REQUEST', 'Invalid API request')
    if (inFlight >= MAX_IN_FLIGHT) return reject(429, 'RATE_LIMITED', 'The pilot is busy; try again shortly')
    inFlight++
    try {
      const body = req.method === 'POST' ? await requestBody(req) : undefined
      if (body === null) return reject(400, 'INVALID_REQUEST', 'Expected a JSON object within the request size limit')
      const headers = new Headers()
      if (admission) {
        for (const name of ['authorization', 'origin']) {
          if (typeof req.headers[name] === 'string') headers.set(name, req.headers[name])
        }
      }
      const request = new Request(`http://${HOST}${req.url}`, { method: req.method, body, headers })
      const response = await handler(request, clientIp)
      res.writeHead(response.status, Object.fromEntries(response.headers))
      res.end(Buffer.from(await response.arrayBuffer()))
    } catch {
      if (!res.headersSent && !res.destroyed) reject(500, 'INTERNAL_ERROR', 'The deadline service could not complete the request')
      else res.destroy()
    } finally {
      inFlight--
    }
  })
  const listening = once(server, 'listening')
  server.listen(port, HOST)
  await listening
  return server
}

async function privatePaths({ keypair, db }) {
  const root = await realpath(join(__dirname, '../..'))
  const outsideRepo = path => path !== root && !path.startsWith(root + sep)
  const makerPath = await realpath(keypair)
  const makerInfo = await stat(makerPath)
  if (!outsideRepo(makerPath) || !makerInfo.isFile() || makerInfo.mode & 0o077) {
    throw new PilotError('Use a private devnet keypair file outside the repo (mode 600)')
  }
  const dbDir = await realpath(dirname(resolve(db)))
  if (!outsideRepo(dbDir) || (await stat(dbDir)).mode & 0o077) {
    throw new PilotError('Use a private quote database directory outside the repo (mode 700)')
  }
  const dbPath = join(dbDir, basename(resolve(db)))
  const dbInfo = await lstat(dbPath).catch(error => { if (error.code !== 'ENOENT') throw error })
  if (dbInfo && (!dbInfo.isFile() || dbInfo.mode & 0o077 || dbInfo.nlink !== 1)) {
    throw new PilotError('Use a private regular quote database file (mode 600)')
  }
  if (dbPath === makerPath) throw new PilotError('The maker keypair and quote database must be different files')
  return { makerPath, dbPath }
}

function pilotAdmission({ origin, wallets, publicWallets }) {
  if (origin === undefined) {
    if (wallets || publicWallets) throw new PilotError('Wallet admission flags require --public-origin and a trusted HTTPS proxy')
    return undefined
  }
  if (Boolean(wallets?.length) === Boolean(publicWallets)) {
    throw new PilotError('Choose --allow-wallet for a tester pilot, or explicitly authorize --allow-public-wallets, not both')
  }
  try { return createAdmission({ origin, walletAllowlist: wallets }) } catch {
    throw new PilotError('Use the exact HTTPS app origin and valid public wallet addresses for the tester allowlist')
  }
}

const usage = `Usage: npm run deadline:devnet:pilot -- --enable-fills --terms <approved.json> --maker-keypair <devnet.json> --db <quotes.sqlite> [--port 8787] [--evidence-dir <path>]
Listens only on 127.0.0.1. Wallet mode needs --public-origin <HTTPS app origin> through a trusted proxy and --allow-wallet <tester> (repeatable). Unrestricted admission requires separate explicit --allow-public-wallets approval.
CLOSEMARK_DEADLINE_PILOT_TOKEN is private (server/proxy only).
Run the read-only deadline:devnet:check on the candidate before approving terms.`

async function main() {
  const { values } = parseArgs({ options: { 'enable-fills': { type: 'boolean' }, terms: { type: 'string' },
    'maker-keypair': { type: 'string' }, db: { type: 'string' }, port: { type: 'string', default: '8787' },
    'public-origin': { type: 'string' }, 'allow-wallet': { type: 'string', multiple: true }, 'allow-public-wallets': { type: 'boolean' },
    'evidence-dir': { type: 'string' }, help: { type: 'boolean', short: 'h' } } })
  if (values.help) return console.log(usage)
  if (!values['enable-fills'] || !values.terms || !values['maker-keypair'] || !values.db) {
    throw new PilotError('Explicit --enable-fills, --terms, --maker-keypair and --db are required; see --help')
  }
  const port = Number(values.port)
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new PilotError('Expected a valid TCP port')
  const token = process.env.CLOSEMARK_DEADLINE_PILOT_TOKEN
  if (!validToken(token)) throw new PilotError('Set a private CLOSEMARK_DEADLINE_PILOT_TOKEN; see --help')
  const admission = pilotAdmission({ origin: values['public-origin'], wallets: values['allow-wallet'], publicWallets: values['allow-public-wallets'] })

  let terms
  try { terms = loadApprovedSeries(JSON.parse(await readFile(values.terms, 'utf8'))) } catch {
    throw new PilotError('Expected complete approved Fed devnet terms; run deadline:devnet:check on the draft candidate first')
  }
  const { makerPath, dbPath } = await privatePaths({ keypair: values['maker-keypair'], db: values.db })
  const maker = await loadKeypair(makerPath)
  if (!maker.publicKey.equals(terms.makerKey)) throw new PilotError('The keypair is not the approved maker')
  const evidenceDir = values['evidence-dir'] && await realpath(values['evidence-dir'])
  if (evidenceDir && !(await stat(evidenceDir)).isDirectory()) throw new PilotError('The evidence path must be a directory')
  const readEvidence = evidenceDir ? hash => readProofFile(join(evidenceDir, `${hash}.json`)) : undefined
  const chain = await createDevnetExecutor({ config: terms.config })
  process.umask(0o077)
  const store = openQuoteStore(dbPath, { binding: terms.binding })
  try {
    const service = createDeadlineService({ config: terms.config, maker, chain, store, readEvidence })
    const server = await listenPilot(service, { port, token, admission })
    server.once('close', () => store.close())
    console.log(`Deadline devnet pilot: http://${HOST}:${port} (${terms.config.seriesId})`)
  } catch (error) {
    store.close()
    throw error
  }
}

if (require.main === module) {
  main().catch(error => {
    // Provider URLs, keypair contents and bearer tokens are not diagnostics.
    const message = error instanceof PilotError ? error.message : error.code === 'EADDRINUSE' ? 'The pilot port is in use'
      : 'Check the private keypair and database, or rerun the read-only devnet preflight to check RPC access'
    console.error(`Deadline pilot not started: ${message}`)
    process.exitCode = 1
  })
}

module.exports = { listenPilot, pilotAdmission }
