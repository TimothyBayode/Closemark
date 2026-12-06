const assert = require('node:assert/strict')
const { mkdtempSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { test } = require('node:test')
const { utils } = require('@anchor-lang/core')
const { getTransactionDecoder } = require('@solana/kit')
const { AccountLayout, MintLayout, TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync, createAssociatedTokenAccountIdempotentInstruction } = require('@solana/spl-token')
const { Keypair, PublicKey, SystemProgram, Transaction } = require('@solana/web3.js')
const { LiteSVM, FailedTransactionMetadata } = require('litesvm')
const {
  COLLATERAL, FED_POOL, PREDICT_PROGRAM, POSITION_LEN, ONE_USDC,
  vaultAccounts, openInstruction, settleInstruction, refundInstruction, claimInstruction, closeInstruction, decodePosition,
  calculateTwap, hashObservations,
} = require('./lib/deadline.cjs')
const { createDeadlineHandler } = require('../backend/deadline/http.cjs')
const { buildProof } = require('../backend/deadline/observations.cjs')
const { runAction } = require('../backend/deadline/resolve-devnet.cjs')
const { loadSeries } = require('../backend/deadline/series.cjs')
const { createDeadlineService } = require('../backend/deadline/service.cjs')
const { openQuoteStore } = require('../backend/deadline/store.cjs')
const { createFixtureConfig } = require('../backend/deadline/test/fixture.cjs')

const binary = join(__dirname, '../programs/deadline-escrow/target/deploy/closemark_deadline.so')
const units = value => BigInt(value) * ONE_USDC
const ata = owner => getAssociatedTokenAddressSync(COLLATERAL, owner)
const rent = (svm, size) => svm.minimumBalanceForRentExemption(BigInt(size))

function fundedEscrow({ program, reference, payer, wallets, referenceCloses }) {
  const svm = new LiteSVM()
  svm.addProgramFromFile(program.toBase58(), binary)
  const airdrop = svm.airdrop(payer.toBase58(), 100_000_000n)
  assert.ok(airdrop && !(airdrop instanceof FailedTransactionMetadata), String(airdrop))

  function put(address, owner, data) {
    svm.setAccount({ address: address.toBase58(), programAddress: owner.toBase58(), data,
      lamports: rent(svm, data.length), executable: false })
  }

  const mint = Buffer.alloc(MintLayout.span)
  const supply = wallets.reduce((sum, [, amount]) => sum + amount, 0n)
  MintLayout.encode({ mintAuthorityOption: 0, mintAuthority: PublicKey.default, supply, decimals: 6,
    isInitialized: true, freezeAuthorityOption: 0, freezeAuthority: PublicKey.default }, mint)
  put(COLLATERAL, TOKEN_PROGRAM_ID, mint)
  for (const [owner, amount] of wallets) {
    const data = Buffer.alloc(AccountLayout.span)
    AccountLayout.encode({ mint: COLLATERAL, owner, amount, delegateOption: 0, delegate: PublicKey.default,
      state: 1, isNativeOption: 0, isNative: 0n, delegatedAmount: 0n, closeAuthorityOption: 0,
      closeAuthority: PublicKey.default }, data)
    put(ata(owner), TOKEN_PROGRAM_ID, data)
  }
  const market = Buffer.alloc(443)
  Buffer.from([219, 190, 213, 55, 0, 227, 198, 154]).copy(market)
  COLLATERAL.toBuffer().copy(market, 48)
  market.writeBigInt64LE(BigInt(referenceCloses), 184)
  put(reference, PREDICT_PROGRAM, market)
  return svm
}

function setTime(svm, time) {
  const clock = svm.getClock()
  clock.unixTimestamp = BigInt(time)
  svm.setClock(clock)
}

function fixture({ shortBalance = 100, referenceCloses = 1_000 } = {}) {
  const program = Keypair.generate().publicKey
  const reference = Keypair.generate().publicKey
  const long = Keypair.generate()
  const short = Keypair.generate()
  const position = Keypair.generate()
  const { authority, vault } = vaultAccounts(program, position.publicKey)
  const longAta = ata(long.publicKey)
  const shortAta = ata(short.publicKey)
  const svm = fundedEscrow({ program, reference, payer: long.publicKey, referenceCloses,
    wallets: [[long.publicKey, units(100)], [short.publicKey, units(shortBalance)]] })

  function send(instructions, extraSigners, error) {
    svm.expireBlockhash()
    const tx = new Transaction({ feePayer: long.publicKey, recentBlockhash: svm.latestBlockhash() }).add(...instructions)
    tx.sign(long, ...extraSigners)
    const result = svm.sendTransaction(getTransactionDecoder().decode(tx.serialize()))
    if (error === undefined) assert.ok(!(result instanceof FailedTransactionMetadata), String(result))
    else {
      assert.ok(result instanceof FailedTransactionMetadata, 'Expected the instruction to be rejected')
      const pattern = error instanceof RegExp ? error : new RegExp(`custom program error: 0x${error.toString(16)}(?:\\s|$)`)
      assert.match(result.meta().logs().join('\n'), pattern)
    }
  }

  const terms = { long: long.publicKey, short: short.publicKey, resolver: long.publicKey, reference,
    quantity: 100n, entry: 600_000n, cutoff: 110, start: 120, end: 130, refundAfter: 150 }
  const initialize = [
    SystemProgram.createAccount({ fromPubkey: long.publicKey, newAccountPubkey: position.publicKey, programId: program,
      lamports: Number(rent(svm, POSITION_LEN)), space: POSITION_LEN }),
    createAssociatedTokenAccountIdempotentInstruction(long.publicKey, vault, authority, COLLATERAL),
    openInstruction(program, position.publicKey, terms),
  ]
  const state = () => decodePosition(Buffer.from(svm.getAccount(position.publicKey.toBase58()).data))
  const balance = address => Buffer.from(svm.getAccount(address.toBase58()).data).readBigUInt64LE(64)
  const balances = () => [balance(longAta), balance(shortAta), balance(vault)]
  const hash = hashObservations({ test: 'settlement window' })
  return {
    setTime: time => setTime(svm, time), balances, state,
    open: error => send(initialize, [position, short], error),
    walletBalances: () => [balance(longAta), balance(shortAta)],
    mark: (error, signer = long, price = 520_000n) => send(
      [settleInstruction(program, position.publicKey, signer.publicKey, price, hash)], signer === long ? [] : [signer], error),
    close: (error, expiresAt = 125) => send(
      [closeInstruction(program, position.publicKey, long.publicKey, short.publicKey, 520_000n, expiresAt)], [short], error),
    closeWithoutShortSignature: () => {
      const instruction = closeInstruction(program, position.publicKey, long.publicKey, short.publicKey, 520_000n, 125)
      instruction.keys[2].isSigner = false
      send([instruction], [], /missing required signature|missing signature for instruction/i)
    },
    refund: error => send([refundInstruction(program, position.publicKey)], [], error),
    longClaim: error => send([claimInstruction(program, position.publicKey, long.publicKey)], [], error),
    shortClaim: error => send([claimInstruction(program, position.publicKey, short.publicKey)], [short], error),
    short, hash,
  }
}

test('atomic match, timed settlement, and exactly-once complementary claims', () => {
  const round = fixture()
  round.setTime(100)
  round.open()
  assert.deepEqual(round.balances(), [40n, 60n, 100n].map(units))
  round.longClaim(10)
  round.mark(4)
  round.setTime(130)
  round.mark(7, round.short)
  round.mark(1, undefined, 1_000_001n)
  round.mark()
  assert.equal(round.state().settlement, 520_000n)
  assert.deepEqual(round.state().observationsHash, round.hash)
  round.mark(6)
  round.longClaim()
  round.longClaim(8)
  round.shortClaim()
  round.shortClaim(8)
  assert.deepEqual(round.balances(), [92n, 108n, 0n].map(units))
  assert.equal(round.state().claims, 3)
})

test('missing observations allow a refund after grace; late settlement is rejected', () => {
  const round = fixture()
  round.setTime(100)
  round.open()
  round.setTime(149)
  round.refund(4)
  round.setTime(150)
  round.mark(5)
  round.refund()
  round.refund(6)
  round.shortClaim()
  round.longClaim()
  assert.equal(round.state().status, 'refunded')
  assert.deepEqual(round.balances(), [100n, 100n, 0n].map(units))
})

test('cannot open at the cutoff or choose a market closing during observation', () => {
  const late = fixture()
  late.setTime(110)
  late.open(3)
  const closing = fixture({ referenceCloses: 129 })
  closing.setTime(100)
  closing.open(2)
})

test('insufficient short collateral rolls back the long deposit', () => {
  const round = fixture({ shortBalance: 20 })
  round.setTime(100)
  round.open(1)
  assert.deepEqual(round.walletBalances(), [100n, 20n].map(units))
})

test('early close needs both participants and a valid expiry, then pays out once', () => {
  const round = fixture()
  round.setTime(100)
  round.open()
  round.closeWithoutShortSignature()
  round.setTime(110)
  round.close(11, 110)
  assert.equal(round.state().status, 'open')
  round.close()
  round.close(6)
  assert.equal(round.state().status, 'closed')
  assert.equal(round.state().settlement, 520_000n)
  assert.deepEqual(Array.from(round.state().observationsHash), Array(32).fill(0))

  // An early close is final: the resolver and the refund path are refused.
  round.setTime(130)
  round.mark(6)
  round.setTime(150)
  round.refund(6)
  round.longClaim()
  round.shortClaim()
  round.longClaim(8)
  round.shortClaim(8)
  assert.deepEqual(round.balances(), [92n, 108n, 0n].map(units))
  assert.equal(round.state().claims, 3)
})

test('a close is refused once the observation window has ended', () => {
  const round = fixture()
  round.setTime(100)
  round.open()
  round.setTime(130)
  round.close(11, 150)
  assert.equal(round.state().status, 'open')
})

test('TWAP weights intervals and rejects gaps, thin pools and single observations', () => {
  const marks = [
    { slot: 1, time: 110, yesMicros: 400_000, minReserve: 10_000_000 },
    { slot: 2, time: 130, yesMicros: 600_000, minReserve: 10_000_000 },
    { slot: 3, time: 150, yesMicros: 500_000, minReserve: 10_000_000 },
  ]
  assert.equal(calculateTwap(marks, 120, 150), 533_333n)
  assert.throws(() => calculateTwap(marks, 120, 191), /cover/)
  assert.throws(() => calculateTwap([marks[0]], 120, 140), /At least two/)
  assert.throws(() => calculateTwap([marks[0], { ...marks[1], minReserve: 1 }], 120, 150), /liquidity/)
})

test('backend-generated transactions against the compiled escrow and SPL Token', async t => {
  const maker = Keypair.generate()
  const trader = Keypair.generate()
  const resolver = Keypair.generate()
  const time = 1_800_000_000
  const config = createFixtureConfig({ maker: maker.publicKey, resolver: resolver.publicKey, time })
  const terms = loadSeries(config, maker)
  const { start, end, refundAfter } = config.schedule
  const proof = buildProof(terms, Array.from({ length: 21 }, (_, i) => ({
    slot: 100 + i, time: start + i * 15, minReserve: 10_000_000, yesMicros: 525_000,
  })))
  const program = new PublicKey(config.escrowProgram)
  const referenceCloses = config.schedule.end + 600
  const svm = fundedEscrow({ program, reference: FED_POOL, payer: maker.publicKey, referenceCloses,
    wallets: [[maker.publicKey, units(100)], [trader.publicKey, units(100)]] })
  svm.warpToSlot(1n)
  svm.expireBlockhash()
  setTime(svm, time)
  const now = () => Number(svm.getClock().unixTimestamp)
  const slot = () => Number(svm.getClock().slot)
  const decoder = getTransactionDecoder()
  const attempts = []
  const openedPositions = new Set()
  let loseResponse = false

  function tokenAccount(address) {
    const account = svm.getAccount(String(address))
    assert.ok(account.exists && account.programAddress === String(TOKEN_PROGRAM_ID), `Missing SPL token account ${address}`)
    return AccountLayout.decode(Buffer.from(account.data))
  }
  const collateral = wallet => wallet ? tokenAccount(ata(wallet)).amount : 0n
  const lamports = wallet => svm.getBalance(String(wallet)) ?? 0n
  const snapshot = vault => ({ trader: collateral(trader.publicKey), maker: collateral(maker.publicKey),
    vault: vault ? tokenAccount(vault).amount : 0n, traderSol: lamports(trader.publicKey), makerSol: lamports(maker.publicKey) })
  function escrowAccount(key) {
    const account = svm.getAccount(String(key))
    return account.exists ? { owner: new PublicKey(account.programAddress), data: Buffer.from(account.data) } : null
  }

  const chain = {
    kind: 'fixture',
    readMarket: async pool => {
      assert.ok(pool.equals(FED_POOL))
      return { open: true, time: now(), end: referenceCloses, yesPriceBaseUnits: 590_000n, minReserveBaseUnits: units(10) }
    },
    readFunding: async ({ maker: wallet, trader: counterparty, minContextSlot }) => {
      assert.ok(wallet.equals(maker.publicKey) && slot() >= minContextSlot)
      return { makerCollateral: collateral(wallet), traderCollateral: collateral(counterparty), makerLamports: lamports(wallet) }
    },
    getRent: async () => ({ positionRent: rent(svm, POSITION_LEN), vaultRent: rent(svm, AccountLayout.span) }),
    getLatestBlockhash: async () => ({ blockhash: svm.latestBlockhash(), lastValidBlockHeight: 150 }),
    isBlockhashValid: async hash => hash === svm.latestBlockhash(),
    getFee: async message => BigInt(message.header.numRequiredSignatures) * 5_000n,
    readEscrows: async keys => ({ slot: slot(), chainTime: now(), accounts: keys.map(escrowAccount) }),
    simulateClose: async bytes => {
      const transaction = decoder.decode(Buffer.from(bytes, 'base64'))
      svm.withSigverify(false)
      try {
        const result = svm.simulateTransaction(transaction)
        assert.ok(!(result instanceof FailedTransactionMetadata), String(result))
        return { ok: true }
      } finally {
        svm.withSigverify(true)
      }
    },
    send: async bytes => {
      // Execute the backend's signed wire bytes, not a rebuilt test transaction.
      attempts.push({ signedBase64: bytes.toString('base64'), result: svm.sendTransaction(decoder.decode(bytes)) })
      if (loseResponse) throw new Error('Lost response after local execution')
    },
    inspectFill: async ({ signature, positionAddress }) => {
      if (loseResponse) throw new Error('Local status read unavailable')
      const result = svm.getTransaction(signature)
      return {
        signatureStatus: !result ? 'missing' : result instanceof FailedTransactionMetadata ? 'failed' : 'confirmed',
        position: escrowAccount(positionAddress),
        blockhashExpired: false, contextSlot: slot(),
      }
    },
  }

  const directory = mkdtempSync(join(tmpdir(), 'closemark-svm-quotes-'))
  const file = join(directory, 'quotes.sqlite')
  let store, handler
  function startService() {
    store = openQuoteStore(file)
    handler = createDeadlineHandler(createDeadlineService({ config, maker, chain, store, now, readEvidence: async () => proof.bytes }))
  }
  t.after(() => {
    store?.close()
    rmSync(directory, { recursive: true, force: true })
  })
  startService()

  async function post(path, body) {
    const response = await handler(new Request(`http://offline.test/api/v1/deadline${path}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    }))
    return { status: response.status, body: await response.json() }
  }

  for (const [side, entry, traderDebit, makerDebit] of [
    ['long', 600_000n, 6_000_000n, 4_000_000n],
    ['short', 580_000n, 4_200_000n, 5_800_000n],
  ]) {
    const { status, body: quote } = await post('/quotes', {
      seriesId: config.seriesId, trader: String(trader.publicKey), side, quantity: '10',
    })
    assert.equal(status, 201, JSON.stringify(quote))
    assert.equal(quote.entryYesPriceBaseUnits, String(entry))
    assert.equal(quote.traderCollateralBaseUnits, String(traderDebit))
    assert.equal(quote.makerCollateralBaseUnits, String(makerDebit))
    const positionAddress = new PublicKey(quote.positionAddress)
    const { authority, vault } = vaultAccounts(program, positionAddress)
    assert.equal(svm.getAccount(quote.positionAddress).exists, false)
    assert.equal(svm.getAccount(String(vault)).exists, false)

    const approval = Transaction.from(Buffer.from(quote.transactionBase64, 'base64'))
    assert.ok(approval.feePayer.equals(maker.publicKey))
    assert.equal(approval.signatures.length, 3)
    assert.ok(approval.signatures.every(item => item.signature === null))
    approval.partialSign(trader)
    assert.deepEqual(approval.signatures.filter(item => item.signature).map(item => String(item.publicKey)), [String(trader.publicKey)])
    const signed = { signedTransactionBase64: approval.serialize({ requireAllSignatures: false }).toString('base64') }
    const fillPath = `/quotes/${quote.quoteId}/fill`
    const before = snapshot()
    const expectedAttempts = attempts.length + 1

    loseResponse = side === 'short'
    const initial = await post(fillPath, signed)
    assert.equal(attempts.length, expectedAttempts, JSON.stringify(initial.body))
    const { result, signedBase64 } = attempts.at(-1)
    assert.ok(!(result instanceof FailedTransactionMetadata), String(result))
    assert.equal(signedBase64, store.get(quote.quoteId).signedBase64)
    assert.equal(initial.status, loseResponse ? 202 : 200, JSON.stringify(initial.body))
    assert.equal(initial.body.status, loseResponse ? 'pending' : 'confirmed')
    assert.equal(initial.body.positionAddress, quote.positionAddress)
    assert.ok(svm.getTransaction(initial.body.transactionSignature), 'The fill signature must match the LiteSVM receipt')

    const account = svm.getAccount(quote.positionAddress)
    assert.ok(account.exists && account.programAddress === String(program))
    const position = decodePosition(Buffer.from(account.data))
    assert.equal(position.status, 'open')
    assert.ok(position[side].equals(trader.publicKey))
    assert.ok(position[side === 'long' ? 'short' : 'long'].equals(maker.publicKey))
    assert.ok(position.resolver.equals(resolver.publicKey) && position.reference.equals(FED_POOL) && position.vault.equals(vault))
    assert.equal(position.quantity, 10n)
    assert.equal(position.entry, entry)
    const { cutoff, start, end, refundAfter } = position
    assert.deepEqual({ cutoff, start, end, refundAfter }, config.schedule)
    const escrow = tokenAccount(vault)
    assert.ok(escrow.owner.equals(authority) && escrow.mint.equals(COLLATERAL))
    const landed = snapshot(vault)
    assert.equal(landed.trader, before.trader - traderDebit)
    assert.equal(landed.maker, before.maker - makerDebit)
    assert.equal(landed.vault, units(10))
    assert.equal(landed.traderSol, before.traderSol)
    assert.ok(before.makerSol - landed.makerSol > account.lamports + svm.getAccount(String(vault)).lamports)

    if (loseResponse) {
      store.close()
      store = null
      startService()
      assert.equal(store.get(quote.quoteId).status, 'pending')
      loseResponse = false
    }
    const retry = await post(fillPath, signed)
    assert.equal(retry.status, 200, JSON.stringify(retry.body))
    assert.equal(retry.body.status, 'confirmed')
    assert.equal(retry.body.transactionSignature, initial.body.transactionSignature)
    assert.equal(retry.body.positionAddress, quote.positionAddress)
    assert.equal(attempts.length, expectedAttempts)
    assert.deepEqual(snapshot(vault), landed)
    openedPositions.add(quote.positionAddress)
    assert.deepEqual(new Set(svm.getProgramAccounts(String(program)).map(item => item.address)), openedPositions)
  }

  await t.test('the independent resolver settles one fill, an outsider refunds the other, and the wallet-built claims empty both vaults', async () => {
    const [long, short] = openedPositions
    const refundPayer = Keypair.generate()
    for (const signer of [trader, resolver, refundPayer]) {
      const result = svm.airdrop(String(signer.publicKey), 1_000_000n)
      assert.ok(result && !(result instanceof FailedTransactionMetadata), String(result))
    }
    const connection = {
      confirmTransaction: async ({ signature }, commitment) => {
        assert.equal(commitment, 'finalized')
        const result = svm.getTransaction(signature)
        assert.ok(result && !(result instanceof FailedTransactionMetadata), String(result))
        return { value: { err: null } }
      },
      getParsedTransaction: async (signature, options) => {
        assert.equal(options.commitment, 'finalized')
        const tx = Transaction.from(Buffer.from(attempts.at(-1).signedBase64, 'base64'))
        assert.equal(utils.bytes.bs58.encode(tx.signature), signature)
        assert.ok(tx.feePayer.equals(resolver.publicKey) && tx.signatures.length === 1)
        return { slot: slot(), meta: { err: null }, transaction: { signatures: [signature], message: { accountKeys: [{ pubkey: tx.feePayer }] } } }
      },
    }
    setTime(svm, end)
    svm.expireBlockhash()
    const settle = () => runAction({ kind: 'settle', positions: [long], terms, chain, connection,
      signer: resolver, evidence: proof.bytes, progress: () => {} })
    const settled = await settle()
    assert.equal(settled.status, 'finalized')
    assert.equal(settled.positions[0].settlementYesPriceBaseUnits, '525000')
    assert.equal(settled.positions[0].observationsHash, proof.hash)
    assert.equal((await settle()).status, 'already-applied')
    assert.equal(attempts.length, 3, 'Two fills and one settlement; the resolver retry did not send')
    const evidence = await handler(new Request(`http://offline.test${settled.positions[0].evidencePath}`))
    assert.equal(evidence.status, 200)
    assert.deepEqual(Buffer.from(await evidence.arrayBuffer()), proof.bytes)

    async function submitWalletAction(position, kind, signer, amount) {
      svm.expireBlockhash()
      const response = await post(`/positions/${position}/${kind}-transaction`, { wallet: String(signer.publicKey) })
      assert.equal(response.status, 200, JSON.stringify(response.body))
      assert.equal(response.body.claimBaseUnits, amount)
      const tx = Transaction.from(Buffer.from(response.body.transactionBase64, 'base64'))
      assert.ok(tx.feePayer.equals(signer.publicKey) && tx.signatures.length === 1 && tx.signature === null)
      tx.sign(signer)
      const result = svm.sendTransaction(decoder.decode(tx.serialize()))
      assert.ok(result && !(result instanceof FailedTransactionMetadata), String(result))
    }
    setTime(svm, refundAfter)
    await submitWalletAction(short, 'refund', refundPayer, null)
    assert.equal(decodePosition(escrowAccount(short).data).status, 'refunded')

    for (const [position, signer, amount] of [[long, trader, 5_250_000n], [long, maker, 4_750_000n],
      [short, trader, 4_200_000n], [short, maker, 5_800_000n]]) {
      const { vault } = decodePosition(escrowAccount(position).data)
      const before = collateral(signer.publicKey)
      const vaultBefore = tokenAccount(vault).amount
      await submitWalletAction(position, 'claim', signer, String(amount))
      assert.equal(collateral(signer.publicKey) - before, amount)
      assert.equal(vaultBefore - tokenAccount(vault).amount, amount)
      const retry = await post(`/positions/${position}/claim-transaction`, { wallet: String(signer.publicKey) })
      assert.equal(retry.status, 409)
      assert.equal(retry.body.error.code, 'ALREADY_CLAIMED')
    }
    for (const position of openedPositions) {
      const state = decodePosition(escrowAccount(position).data)
      assert.equal(state.claims, 3)
      assert.equal(tokenAccount(state.vault).amount, 0n)
    }
  })

  await t.test('an early close pays both wallets atomically and can be retried across a restart', async () => {
    setTime(svm, time)
    function approve(quote) {
      const tx = Transaction.from(Buffer.from(quote.transactionBase64, 'base64'))
      tx.partialSign(trader)
      return { signedTransactionBase64: tx.serialize({ requireAllSignatures: false }).toString('base64') }
    }

    for (const [side, traderPayout] of [['long', 5_800_000n], ['short', 4_000_000n]]) {
      svm.expireBlockhash()
      const entry = await post('/quotes', { seriesId: config.seriesId, trader: String(trader.publicKey), side, quantity: '10' })
      assert.equal(entry.status, 201, JSON.stringify(entry.body))
      const opened = await post(`/quotes/${entry.body.quoteId}/fill`, approve(entry.body))
      assert.equal(opened.body.status, 'confirmed', JSON.stringify(opened.body))
      const { positionAddress } = opened.body
      const { vault } = vaultAccounts(program, new PublicKey(positionAddress))
      const before = snapshot(vault)

      svm.expireBlockhash()
      const close = await post('/close-quotes', { seriesId: config.seriesId, trader: String(trader.publicKey), positionAddress })
      assert.equal(close.status, 201, JSON.stringify(close.body))
      assert.equal(close.body.payoutBaseUnits, String(traderPayout))
      assert.deepEqual(snapshot(vault), before, 'a quote does not move funds')

      const fillPath = `/close-quotes/${close.body.quoteId}/fill`
      const signed = approve(close.body)
      const submissions = attempts.length
      loseResponse = true
      const pending = await post(fillPath, signed)
      assert.equal(pending.status, 202, JSON.stringify(pending.body))
      const { result } = attempts.at(-1)
      assert.ok(!(result instanceof FailedTransactionMetadata), String(result))
      const after = snapshot(vault)
      assert.equal(after.trader - before.trader, traderPayout)
      assert.equal(after.maker - before.maker, units(10) - traderPayout)
      assert.equal(after.vault, 0n)
      assert.equal(after.traderSol, before.traderSol)
      const position = decodePosition(escrowAccount(positionAddress).data)
      assert.equal(position.status, 'closed')
      assert.equal(position.claims, 3)

      store.close()
      store = null
      startService()
      loseResponse = false
      const retry = await post(fillPath, signed)
      assert.equal(retry.status, 200, JSON.stringify(retry.body))
      assert.equal(retry.body.status, 'confirmed')
      assert.equal(retry.body.transactionSignature, pending.body.transactionSignature)
      assert.equal(attempts.length, submissions + 1)
      assert.deepEqual(snapshot(vault), after)
    }
  })
})
