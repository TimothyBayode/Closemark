const assert = require('node:assert/strict')
const { test } = require('node:test')
const { mkdtemp, rm, writeFile } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { ASSOCIATED_TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } = require('@solana/spl-token')
const { Keypair, Transaction } = require('@solana/web3.js')
const { utils } = require('@anchor-lang/core')
const { COLLATERAL, ONE_USDC, decodePosition } = require('../../../scripts/lib/deadline.cjs')
const { createDeadlineHandler } = require('../http.cjs')
const { buildProof } = require('../observations.cjs')
const { runAction, runResolver } = require('../resolve-devnet.cjs')
const { loadSeries } = require('../series.cjs')
const { createDeadlineService } = require('../service.cjs')
const { openQuoteStore } = require('../store.cjs')
const { createFixture, createApprovedConfig } = require('./fixture.cjs')

async function setup(t) {
  const fixture = createFixture()
  const { config, maker, resolver, state, balance } = fixture
  const terms = loadSeries(config, maker)
  const trader = fixture.wallet()
  const outsider = fixture.wallet()
  const { start, end } = config.schedule
  const proof = buildProof(terms, Array.from({ length: 21 }, (_, index) => ({ slot: 2_000 + index,
    time: start + index * 15, minReserve: 10_000_000, yesMicros: 525_000 })))
  let artifact = proof.bytes
  const store = openQuoteStore(':memory:')
  t.after(() => store.close())
  const service = createDeadlineService({ ...fixture, store, readEvidence: async hash => {
    assert.equal(hash, proof.hash)
    if (!artifact) throw Object.assign(new Error('missing artifact'), { code: 'ENOENT' })
    return artifact
  } })
  const positions = []
  for (const side of ['long', 'short']) {
    const quote = await service.quote({ seriesId: config.seriesId, side, trader: String(trader.publicKey), quantity: '1' })
    const tx = Transaction.from(Buffer.from(quote.transactionBase64, 'base64'))
    tx.partialSign(trader)
    const fill = await service.fill(quote.quoteId, { signedTransactionBase64: tx.serialize({ requireAllSignatures: false }).toString('base64') })
    assert.equal(fill.status, 'confirmed')
    positions.push(fill.positionAddress)
  }
  state.time = end

  const sends = []
  const receipts = new Map()
  const control = { loseResponse: false, rpcDownAfterSend: false, corruptReceipt: false }
  const chain = { ...fixture.chain, send: async (bytes, signature) => {
    const tx = Transaction.from(bytes)
    const payer = tx.feePayer
    assert.ok(tx.verifySignatures())
    assert.equal(tx.signatures.length, 1)
    assert.equal(utils.bytes.bs58.encode(tx.signature), signature)
    sends.push(tx)
    const keys = tx.compileMessage().accountKeys
    const tokenMeta = (address, amount) => ({ accountIndex: keys.findIndex(key => key.equals(address)),
      mint: String(COLLATERAL), uiTokenAmount: { amount: String(amount) } })
    const preTokenBalances = []
    const postTokenBalances = []
    const escrowInstructions = tx.instructions.filter(ix => ix.programId.equals(terms.program))
    assert.ok(escrowInstructions.length)
    for (const ix of escrowInstructions) {
      const entry = state.positions.get(String(ix.keys[0].pubkey))
      const data = Buffer.from(entry.data)
      const view = decodePosition(data)
      switch (ix.data[0]) {
        case 1:
          assert.deepEqual(tx.instructions, escrowInstructions)
          assert.ok(payer.equals(resolver.publicKey) && ix.keys[1].pubkey.equals(payer))
          assert.equal(view.status, 'open')
          assert.ok(state.time >= view.end && state.time < view.refundAfter)
          assert.equal(ix.data.readBigUInt64LE(1), proof.price)
          assert.equal(ix.data.subarray(9).toString('hex'), proof.hash)
          data[1] = 2
          ix.data.copy(data, 212, 1)
          break
        case 2:
          assert.equal(tx.instructions.length, 1)
          assert.equal(ix.keys.length, 1, 'No resolver/participant account is necessary for a refund')
          assert.equal(view.status, 'open')
          assert.ok(state.time >= view.refundAfter)
          data[1] = 3
          break
        case 3: {
          assert.equal(tx.instructions.length, 2)
          assert.ok(tx.instructions[0].programId.equals(ASSOCIATED_TOKEN_PROGRAM_ID))
          assert.deepEqual(tx.instructions[0].data, Buffer.from([1]))
          assert.ok(ix.keys[1].pubkey.equals(payer) && ix.keys[3].pubkey.equals(view.vault))
          const destination = getAssociatedTokenAddressSync(COLLATERAL, payer)
          assert.ok(ix.keys[5].pubkey.equals(destination) && tx.instructions[0].keys[1].pubkey.equals(destination))
          assert.ok(view.long.equals(payer) || view.short.equals(payer))
          const bit = view.long.equals(payer) ? 1 : 2
          assert.equal(view.claims & bit, 0)
          assert.ok(['settled', 'refunded'].includes(view.status))
          const mark = view.status === 'settled' ? view.settlement : view.entry
          const amount = view.quantity * (bit === 1 ? mark : ONE_USDC - mark)
          preTokenBalances.push(tokenMeta(destination, balance(payer)), tokenMeta(view.vault, balance(view.vault)))
          state.balances.set(String(payer), balance(payer) + amount)
          state.balances.set(String(view.vault), balance(view.vault) - amount)
          postTokenBalances.push(tokenMeta(destination, balance(payer) + (control.corruptReceipt ? 1n : 0n)), tokenMeta(view.vault, balance(view.vault)))
          data[2] |= bit
          break
        }
        default: assert.fail('Unexpected payout instruction')
      }
      state.positions.set(String(ix.keys[0].pubkey), { ...entry, data })
    }
    state.slot++
    receipts.set(signature, { slot: state.slot, transaction: { signatures: [signature], message: { accountKeys: keys.map(pubkey => ({ pubkey })) } },
      meta: { err: null, preTokenBalances, postTokenBalances } })
    if (control.loseResponse) throw new Error('The RPC lost the response after landing')
  } }
  const connection = {
    confirmTransaction: async ({ signature, lastValidBlockHeight }, commitment) => {
      assert.equal(commitment, 'finalized')
      assert.equal(lastValidBlockHeight, 150)
      if (control.rpcDownAfterSend) throw new Error('Finality temporarily unavailable')
      assert.ok(receipts.has(signature))
      return { value: { err: null } }
    },
    getParsedTransaction: async (signature, options) => {
      assert.equal(options.commitment, 'finalized')
      return receipts.get(signature)
    },
  }
  const log = []
  const action = (kind, signer, selected, evidence = proof.bytes) => runAction({ kind, signer, positions: selected,
    terms, chain, connection, evidence, progress: text => log.push(text) })
  const handler = createDeadlineHandler(service)
  const call = async (position, suffix = '', body) => {
    const response = await handler(new Request(`http://offline.test/api/v1/deadline/positions/${position}${suffix}`, {
      method: body === undefined ? 'GET' : 'POST', body: JSON.stringify(body),
    }))
    const bytes = Buffer.from(await response.arrayBuffer())
    return { status: response.status, bytes, json: JSON.parse(bytes.toString('utf8')) }
  }
  return { ...fixture, service, trader, outsider, proof, positions, sends, control, action, call, log,
    setArtifact: bytes => { artifact = bytes } }
}

test('simulated backend fills can be settled by the independent resolver or refunded, then claimed once by each wallet', async t => {
  const f = await setup(t)
  const [long, short] = f.positions
  const before = await f.call(long)
  assert.equal(before.json.status, 'open')
  assert.deepEqual(before.json.collateralBaseUnits, { long: '600000', short: '400000' })
  assert.equal(before.json.claims.long.payoutBaseUnits, null)
  assert.equal((await f.call(long, '/evidence')).json.error.code, 'EVIDENCE_NOT_FOUND')

  f.control.loseResponse = true
  const settled = await f.action('settle', f.resolver, [long])
  assert.equal(settled.status, 'finalized')
  assert.equal(settled.positions[0].settlementYesPriceBaseUnits, '525000')
  assert.equal(settled.positions[0].observationsHash, f.proof.hash)
  assert.ok(f.log[0].includes(settled.transactionSignature))
  assert.deepEqual((await f.call(long, '/evidence')).bytes, f.proof.bytes, 'The API returns the exact hashed bytes')
  f.setArtifact(null)
  assert.equal((await f.call(long, '/evidence')).status, 404)
  f.setArtifact(Buffer.from('unverified evidence'))
  assert.equal((await f.call(long, '/evidence')).json.error.code, 'EVIDENCE_UNAVAILABLE')

  const wallet = String(f.trader.publicKey)
  assert.equal((await f.call(short, '/claim-transaction', { wallet })).json.error.code, 'POSITION_NOT_FINALIZED')
  assert.equal((await f.call(long, '/claim-transaction', { wallet: String(f.outsider.publicKey) })).status, 403)
  const claim = await f.call(long, '/claim-transaction', { wallet })
  assert.equal(claim.json.claimBaseUnits, '525000')
  assert.equal(claim.json.feePayer, wallet)
  const unsigned = Transaction.from(Buffer.from(claim.json.transactionBase64, 'base64'))
  assert.equal(unsigned.signatures.length, 1)
  assert.equal(unsigned.signatures[0].signature, null)
  assert.equal(unsigned.instructions.length, 2)
  assert.equal(f.sends.length, 1, 'Building a refund or claim is never a broadcast')

  const { refundAfter } = f.config.schedule
  f.state.time = refundAfter - 1
  assert.equal((await f.call(short, '/refund-transaction', { wallet })).json.error.code, 'REFUND_NOT_ELIGIBLE')
  f.state.time++
  assert.equal((await f.call(short)).json.refundEligible, true)
  const refund = await f.call(short, '/refund-transaction', { wallet: String(f.outsider.publicKey) })
  assert.equal(refund.json.claimBaseUnits, null)
  const refundTx = Transaction.from(Buffer.from(refund.json.transactionBase64, 'base64'))
  assert.ok(refundTx.feePayer.equals(f.outsider.publicKey))
  assert.equal(refundTx.instructions[0].data[0], 2)
  assert.equal((await f.action('refund', f.outsider, [short])).positions[0].status, 'refunded')
  await assert.rejects(f.action('refund', f.outsider, [long]), { code: 'REFUND_NOT_ELIGIBLE' })

  const expected = [['525000', '475000'], ['420000', '580000']]
  for (const [index, position] of f.positions.entries()) {
    for (const [i, signer] of [f.trader, f.maker].entries()) {
      assert.equal((await f.action('claim', signer, [position])).claimBaseUnits, expected[index][i])
      assert.equal((await f.action('claim', signer, [position])).status, 'already-applied')
    }
    const view = await f.service.getPosition(position)
    assert.ok(view.claims.long.claimed && view.claims.short.claimed)
    assert.equal(f.balance(view.vaultAddress), 0n)
  }
  assert.equal((await f.call(long, '/claim-transaction', { wallet })).json.error.code, 'ALREADY_CLAIMED')
  assert.equal((await f.action('refund', f.outsider, [short])).status, 'already-applied')
  assert.equal(f.sends.length, 6, 'One settle, one refund and four claims; no retries were sent')
})

test('settlement can batch both positions; timing, account terms and signer are checked before paying any fees', async t => {
  const f = await setup(t)
  const [long] = f.positions
  await assert.rejects(f.action('settle', f.maker, f.positions), { code: 'RESOLVER_MISMATCH' })
  await assert.rejects(f.action('settle', f.resolver, f.positions, Buffer.from('{}')), { code: 'INVALID_EVIDENCE' })
  const { end, refundAfter } = f.config.schedule
  for (const time of [end - 1, refundAfter]) {
    f.state.time = time
    await assert.rejects(f.action('settle', f.resolver, f.positions), { code: 'SETTLEMENT_NOT_DUE' })
  }
  const account = f.state.positions.get(long)
  const data = Buffer.from(account.data)
  Keypair.generate().publicKey.toBuffer().copy(data, 132)
  f.state.positions.set(long, { ...account, data })
  assert.equal((await f.call(long)).status, 404)
  f.state.positions.set(long, account)
  f.state.time = end
  assert.equal(f.sends.length, 0)
  const fill = await f.action('settle', f.resolver, f.positions)
  assert.equal(f.sends[0].instructions.length, 2)
  assert.deepEqual(fill.positions.map(view => view.observationsHash), [f.proof.hash, f.proof.hash])
  assert.equal((await f.action('settle', f.resolver, f.positions)).status, 'already-applied')
  assert.equal(f.sends.length, 1)
})

test('a lost finality read never causes a replacement transaction, and mismatched receipt debits are not success', async t => {
  const f = await setup(t)
  const [long] = f.positions
  f.control.rpcDownAfterSend = true
  await assert.rejects(f.action('settle', f.resolver, [long]), { code: 'ACTION_UNVERIFIED' })
  assert.equal(f.log.length, 1, 'Original signature is reported even if finality could not be read')
  f.control.rpcDownAfterSend = false
  assert.equal((await f.action('settle', f.resolver, [long])).status, 'already-applied')
  assert.equal(f.sends.length, 1)
  f.control.corruptReceipt = true
  await assert.rejects(f.action('claim', f.trader, [long]), { code: 'ACTION_UNVERIFIED' })
  assert.equal(f.sends.length, 2)
})

test('resolver CLI requires explicit submission approval and approved terms; status only uses a read-only port', async t => {
  const f = await setup(t)
  const directory = await mkdtemp(join(tmpdir(), 'closemark-resolver-args-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const termsPath = join(directory, 'terms.json')
  const [position] = f.positions
  const options = { connect: () => assert.fail('Should reject before RPC setup') }
  const args = ['--terms', termsPath, '--position', position]
  for (const command of [['claim'], ['refund', '--keypair', 'do-not-read'], ['status', '--submit']]) {
    await assert.rejects(runResolver({ ...options, args: [...command, ...args] }), /both are required/)
  }
  const approved = createApprovedConfig({ maker: f.maker.publicKey, resolver: f.resolver.publicKey, time: 1_800_000_000 })
  await writeFile(termsPath, JSON.stringify({ ...approved, status: 'draft' }), { mode: 0o600 })
  await assert.rejects(runResolver({ ...options, args: ['status', ...args] }), /separate locally approved/)
  await writeFile(termsPath, JSON.stringify(approved))
  let report
  await runResolver({ args: ['status', ...args], connect: () => ({}), createReader: async () => f.chain,
    createExecutor: () => assert.fail('Status never creates an executor'), write: value => { report = JSON.parse(value) } })
  assert.equal(report.positionAddress, position)
  assert.equal(report.status, 'open')
  assert.equal(f.sends.length, 0)
})
