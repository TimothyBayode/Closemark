const { readFile, lstat, realpath, stat } = require('node:fs/promises')
const { basename, dirname, extname, join, resolve, sep } = require('node:path')
const { parseArgs } = require('node:util')
const { utils } = require('@anchor-lang/core')
const { COLLATERAL, settleInstruction } = require('../../scripts/lib/deadline.cjs')
const { explorer, loadKeypair, readReceipt, tokenBalances, tokenBalancesAt } = require('../../scripts/lib/devnet.cjs')
const { createDevnetReader, createDevnetExecutor, defaultConnection } = require('./devnet-chain.cjs')
const { DeadlineError } = require('./errors.cjs')
const { collectWindow, openObservationJournal, publishProof, readProofFile, verifyProof } = require('./observations.cjs')
const { actionTransaction, claimed, positionView, readPositions, sideOf, walletAction } = require('./positions.cjs')
const { loadApprovedSeries, walletAddress } = require('./series.cjs')

const actionKinds = ['settle', 'refund', 'claim']
const invalid = message => new DeadlineError(400, 'INVALID_REQUEST', message)
const unverified = () => new DeadlineError(503, 'ACTION_UNVERIFIED',
  'Check the reported signature and finalized position before retrying. Do not replace a transaction with an unknown outcome.')

async function runAction({ kind, terms, chain, connection, positions, signer, evidence, progress = console.error }) {
  if (!actionKinds.includes(kind) || positions.length > (kind === 'settle' ? 2 : 1)) throw invalid('Unexpected action or number of positions')
  const wallet = signer.publicKey
  if (kind === 'settle' && !wallet.equals(terms.resolver)) {
    throw new DeadlineError(403, 'RESOLVER_MISMATCH', 'Only the approved independent resolver can sign settlement')
  }
  const proof = kind === 'settle' ? verifyProof(terms, evidence) : null
  const matches = ({ state }) => {
    if (kind === 'settle') return state.status === 'settled' && state.settlement === proof.price && state.observationsHash.toString('hex') === proof.hash
    if (kind === 'refund') return state.status === 'refunded'
    const side = sideOf(state, wallet)
    return Boolean(side && claimed(state, side))
  }
  // A confirmed view catches retries that already landed, without wasting the
  // short resolver grace period waiting for the observation end to finalize.
  const before = await readPositions(terms, chain, positions, { commitment: 'confirmed' })
  const remaining = before.filter(position => !matches(position))
  let amount = null
  const instructions = remaining.flatMap(position => {
    if (kind !== 'settle') {
      const action = walletAction(kind, terms.program, position, wallet)
      amount = action.amount
      return action.instructions
    }
    const { state, chainTime, key } = position
    if (state.status !== 'open') throw new DeadlineError(409, 'POSITION_NOT_OPEN', 'This position is already finalized with a different outcome')
    if (chainTime < state.end || chainTime >= state.refundAfter) {
      throw new DeadlineError(409, 'SETTLEMENT_NOT_DUE', 'Settlement must land at or after observation end and before refund eligibility')
    }
    return [settleInstruction(terms.program, key, wallet, proof.price, Buffer.from(proof.hash, 'hex'))]
  })

  const result = (status, signature, snapshots, claimBaseUnits = null) => ({ action: kind, status, transactionSignature: signature,
    transactionUrl: signature ? explorer('tx', signature) : null, claimBaseUnits,
    positions: snapshots.map(snapshot => positionView(terms, snapshot)) })
  if (!instructions.length) {
    const finalized = await readPositions(terms, chain, positions)
    if (!finalized.every(matches)) throw unverified()
    return result('already-applied', null, finalized)
  }

  const tx = await actionTransaction(chain, wallet, instructions)
  tx.sign(signer)
  const bytes = tx.serialize()
  const signature = utils.bytes.bs58.encode(tx.signature)
  // Print the transaction identity before sending. A timeout is ambiguous;
  // this command never builds a replacement or retries a fresh signature.
  progress(`${kind}: ${explorer('tx', signature)} (lastValidBlockHeight ${tx.lastValidBlockHeight})`)
  try { await chain.send(bytes, signature) } catch { /* Reconcile the same signature after a lost response. */ }
  let confirmation
  try {
    confirmation = await connection.confirmTransaction({ signature, blockhash: tx.recentBlockhash,
      lastValidBlockHeight: tx.lastValidBlockHeight, abortSignal: AbortSignal.timeout(90_000) }, 'finalized')
  } catch { throw unverified() }
  if (!confirmation?.value) throw unverified()
  if (confirmation.value.err != null) throw new DeadlineError(409, 'TRANSACTION_FAILED', 'The reported transaction failed on devnet')
  try {
    const receipt = await readReceipt(connection, signature, { commitment: 'finalized' })
    const { signatures, message } = receipt.transaction
    if (signatures[0] !== signature || !message.accountKeys[0]?.pubkey.equals(wallet)) throw unverified()
    const after = await readPositions(terms, chain, positions, { minContextSlot: receipt.slot })
    if (!after.every(matches)) throw unverified()
    if (kind === 'claim') {
      const tokens = tokenBalances(receipt, COLLATERAL, wallet, true)
      const vault = tokenBalancesAt(receipt, COLLATERAL, after[0].state.vault)
      if (tokens.after - tokens.before !== amount || vault.before - vault.after !== amount) throw unverified()
    }
    return result('finalized', signature, after, amount?.toString() ?? null)
  } catch { throw unverified() }
}

const usage = `Usage: npm run deadline:devnet:resolve -- <command> --terms <approved.json> [options]
  status  --position <position>
  collect --journal <private.sqlite> --evidence-dir <directory>
  settle  --position <position> [--position <second>] --evidence <hash.json> --keypair <resolver.json> --submit
  refund  --position <position> --keypair <funded-fee-payer.json> --submit
  claim   --position <position> --keypair <participant.json> --submit
Status and collect cannot broadcast. The resolver signs only settlement. These commands never open a position.`

async function outsideRepo(path) {
  const root = await realpath(join(__dirname, '../..'))
  return path !== root && !path.startsWith(root + sep)
}

async function privateSigner(path) {
  const real = await realpath(path)
  const file = await stat(real)
  if (!await outsideRepo(real) || !file.isFile() || (file.mode & 0o077)) throw invalid('Use a private signer file outside the repository (mode 600)')
  return loadKeypair(real)
}

async function privateJournal(path) {
  const dir = await realpath(dirname(resolve(path)))
  if (!await outsideRepo(dir) || (await stat(dir)).mode & 0o077 || extname(path) !== '.sqlite') {
    throw invalid('Use a .sqlite journal in a private directory outside the repository (mode 700)')
  }
  const file = join(dir, basename(path))
  const info = await lstat(file).catch(error => { if (error.code !== 'ENOENT') throw error })
  if (info && (!info.isFile() || info.mode & 0o077 || info.nlink !== 1)) throw invalid('Use a private regular journal file (mode 600)')
  return file
}

async function runResolver({ args = process.argv.slice(2), connect = defaultConnection, createReader = createDevnetReader,
  createExecutor = createDevnetExecutor, write = console.log, progress = console.error } = {}) {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { terms: { type: 'string' },
    position: { type: 'string', multiple: true }, journal: { type: 'string' }, 'evidence-dir': { type: 'string' },
    evidence: { type: 'string' }, keypair: { type: 'string' }, submit: { type: 'boolean' }, help: { type: 'boolean', short: 'h' } } })
  if (values.help) return write(usage)
  const [kind] = positionals
  const positions = values.position ?? []
  const action = actionKinds.includes(kind)
  if (positionals.length !== 1 || (!action && kind !== 'status' && kind !== 'collect') || !values.terms) {
    throw invalid('Choose a resolver command and supply --terms; see --help')
  }
  if (action ? !values.submit || !values.keypair : values.submit || values.keypair) {
    throw invalid('Only settle, refund and claim accept --submit and --keypair; both are required for those commands')
  }
  if ((kind === 'collect' ? positions.length !== 0 : !positions.length || positions.length > (kind === 'settle' ? 2 : 1))
      || positions.some(position => !walletAddress(position)) || new Set(positions).size !== positions.length) {
    throw invalid('Expected the specified number of distinct position public addresses; see --help')
  }
  if ((kind === 'settle' ? !values.evidence : values.evidence) || (kind === 'collect' ? !values.journal || !values['evidence-dir'] : values.journal || values['evidence-dir'])) {
    throw invalid('Use --evidence for settlement, or --journal and --evidence-dir for collection; see --help')
  }
  let terms
  try { terms = loadApprovedSeries(JSON.parse(await readFile(values.terms, 'utf8'))) } catch {
    throw invalid('Use a separate locally approved Fed devnet terms file; see the integration guide')
  }
  const connection = connect()
  const chain = await (action ? createExecutor : createReader)({ config: terms.config, connection })
  if (kind === 'status') {
    const [snapshot] = await readPositions(terms, chain, positions)
    return write(JSON.stringify(positionView(terms, snapshot), null, 2))
  }
  if (kind === 'collect') {
    const directory = await realpath(values['evidence-dir'])
    if (!await outsideRepo(directory) || !(await stat(directory)).isDirectory()) throw invalid('Use a separate evidence directory outside the repository')
    const journal = openObservationJournal(await privateJournal(values.journal), terms)
    try {
      const proof = await collectWindow({ terms, chain, journal, onSample: ({ slot, time }) => progress(`Observed PREDICT slot ${slot} at ${time}`) })
      const evidencePath = await publishProof(directory, proof)
      return write(JSON.stringify({ observationsHash: proof.hash, settlementYesPriceBaseUnits: String(proof.price), evidencePath }, null, 2))
    } finally { journal.close() }
  }
  const evidence = kind === 'settle' ? await readProofFile(values.evidence) : undefined
  const signer = await privateSigner(values.keypair)
  const result = await runAction({ kind, terms, chain, connection, positions, signer, evidence, progress })
  write(JSON.stringify(result, null, 2))
}

if (require.main === module) {
  process.umask(0o077)
  runResolver().catch(error => {
    const message = error instanceof DeadlineError ? `${error.code}: ${error.message}`
      : 'Check the local arguments and files, and rerun devnet preflight. If a signature was printed, reconcile it before retrying.'
    console.error(`Devnet resolver incomplete: ${message}`)
    process.exitCode = 1
  })
}

module.exports = { runAction, runResolver }
