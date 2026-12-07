// Mounts the real deadline quote service in a Node dev/preview server.
//
// The service stays off unless both CLOSEMARK_DEADLINE_CONFIG and
// CLOSEMARK_MAKER_KEYPAIR are set. With terms but no funded maker key the
// endpoint keeps the draft-only behaviour from vite.config.ts, so a checkout
// without keys can never look tradable.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createRequire } from 'node:module'
import { failureCode } from './rpc-proxy.mjs'

export { handleNodeRequest } from './node-request.mjs'

const require = createRequire(import.meta.url)

let pending = null

function loadJson(path, label) {
  try {
    return JSON.parse(readFileSync(resolve(path), 'utf8'))
  } catch {
    throw new Error(`Could not read the ${label} JSON at ${path}`)
  }
}

export function deadlineConfigured() {
  return Boolean(process.env.CLOSEMARK_DEADLINE_CONFIG && makerSecretConfigured())
}

function makerSecretConfigured() {
  return Boolean(process.env.CLOSEMARK_MAKER_KEYPAIR_JSON || process.env.CLOSEMARK_MAKER_KEYPAIR)
}

/**
 * The maker key comes from a file locally, or from a single-line secret on a
 * host where uploading the keypair file is awkward. The JSON is the same byte
 * array `solana-keygen` writes: [12, 34, ...].
 */
function loadMakerSecret() {
  const inline = process.env.CLOSEMARK_MAKER_KEYPAIR_JSON
  if (!inline) return loadJson(process.env.CLOSEMARK_MAKER_KEYPAIR, 'maker keypair')
  try {
    const parsed = JSON.parse(inline)
    if (!Array.isArray(parsed)) throw new Error()
    return parsed
  } catch {
    throw new Error('CLOSEMARK_MAKER_KEYPAIR_JSON must be a JSON array of 64 secret-key bytes')
  }
}

/** Builds the handler once; later requests reuse the same store and connection. */
export async function deadlineHandler() {
  if (pending) return pending
  pending = connect()
  try {
    return await pending
  } catch (error) {
    pending = null
    throw error
  }
}

async function connect() {
  const config = loadJson(process.env.CLOSEMARK_DEADLINE_CONFIG, 'deadline terms')
  if (config?.status !== 'live') {
    throw new Error('This mount requires live terms; approved pilot terms require the separate pilot listener')
  }
  const secret = loadMakerSecret()
  const { Keypair } = require('@solana/web3.js')
  let maker
  try {
    maker = Keypair.fromSecretKey(Uint8Array.from(secret))
  } catch {
    throw new Error('The maker keypair file is not a Solana secret key array')
  }
  if (maker.publicKey.toBase58() !== config.execution?.maker) {
    throw new Error('The maker keypair does not match execution.maker in the terms file')
  }
  const { createLiveDevnetExecutor } = require('../backend/deadline/devnet-chain.cjs')
  const { createDeadlineService } = require('../backend/deadline/service.cjs')
  const { createDeadlineHandler } = require('../backend/deadline/http.cjs')
  const { openQuoteStore } = require('../backend/deadline/store.cjs')

  const chain = await createLiveDevnetExecutor({ config, maker }).catch(error => {
    // Keep the cause: "ENOTFOUND" and "HTTP_403" mean very different fixes, and
    // this message is shown in the UI and in /api/health.
    const code = failureCode(error)
    throw new Error(`The quote service could not reach the configured RPC endpoint (${code}).`
      + ' Check CLOSEMARK_DEVNET_RPC_URL and network access.')
  })
  const store = openQuoteStore(process.env.CLOSEMARK_QUOTE_STORE ?? '.keys/deadline-quotes.sqlite')
  const service = createDeadlineService({ config, maker, chain, store })
  return createDeadlineHandler(service, { allowOrigin: process.env.CLOSEMARK_ALLOWED_ORIGIN ?? null })
}
