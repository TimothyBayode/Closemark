const assert = require('node:assert/strict')
const { utils } = require('@anchor-lang/core')
const { capitalPhi, phi } = require('@pm-amm/sdk/math')
const { ComputeBudgetProgram, Keypair, PublicKey, SystemInstruction, Transaction } = require('@solana/web3.js')
const { COLLATERAL, FED_POOL, ONE_USDC, POSITION_LEN, claimInstruction, decodePosition } = require('../../../scripts/lib/deadline.cjs')
const draft = require('../fed-series.devnet.draft.json')

function createFixtureConfig({ maker, resolver, time, reservationCap = '10000000' }) {
  const config = structuredClone(draft)
  config.status = 'fixture'
  config.resolver = resolver.toBase58()
  config.schedule = { cutoff: time + 120, start: time + 125, end: time + 425, refundAfter: time + 515 }
  config.execution = { ...config.execution, maker: maker.toBase58(), maxReservedMakerCollateralBaseUnits: reservationCap,
    pricingPolicy: { kind: 'fixture-fixed', longEntryYesPriceBaseUnits: '600000', shortEntryYesPriceBaseUnits: '580000', maxReferenceAgeSeconds: 15 } }
  return config
}

function createApprovedConfig(options) {
  const config = createFixtureConfig(options)
  config.status = 'approved'
  config.execution.pricingPolicy = { kind: 'predict-fee-aware', makerBufferBaseUnits: '1000', maxReferenceAgeSeconds: 15 }
  return config
}

function curveMarket(z = 0, liquidity = 100_000_000) {
  const base = z * capitalPhi(z) + phi(z)
  return { yes: liquidity * (base - z), no: liquidity * base, liquidity,
    yesPriceBaseUnits: BigInt(Math.round(capitalPhi(z) * Number(ONE_USDC))) }
}

function createFixture({ reservationCap } = {}) {
  const maker = Keypair.generate()
  const resolver = Keypair.generate()
  const time = 1_800_000_000
  const config = createFixtureConfig({ maker: maker.publicKey, resolver: resolver.publicKey, time, reservationCap })
  const program = new PublicKey(config.escrowProgram)
  const state = {
    time, height: 100, slot: 1, referenceAge: 0, referenceEnd: time + 1000,
    makerLamports: 100_000_000n, sendMode: 'confirm', inspectDown: false, supportsClose: true,
    attempts: [], positions: new Map(), status: new Map(), balances: new Map(), fundingSlots: [],
  }
  const positionRent = 3_000_000n
  const vaultRent = 2_000_000n
  const balance = owner => state.balances.get(String(owner)) ?? 0n
  const fee = message => 5000n * BigInt(message.header.numRequiredSignatures)
  const blockhash = Keypair.generate().publicKey.toBase58()
  const lastValidBlockHeight = 150

  state.balances.set(String(maker.publicKey), 100n * ONE_USDC)

  function wallet(amount = 100n * ONE_USDC) {
    const account = Keypair.generate()
    state.balances.set(String(account.publicKey), amount)
    return account
  }

  const chain = {
    kind: 'fixture',
    readMarket: async pool => {
      assert.ok(pool.equals(FED_POOL))
      return { open: true, time: state.time - state.referenceAge, end: state.referenceEnd,
        yesPriceBaseUnits: 590_000n, minReserveBaseUnits: 10_000_000n }
    },
    readFunding: async ({ maker: key, trader, minContextSlot }) => {
      assert.ok(key.equals(maker.publicKey))
      assert.ok(state.slot >= minContextSlot)
      state.fundingSlots.push(minContextSlot)
      return { makerCollateral: balance(key), traderCollateral: balance(trader), makerLamports: state.makerLamports }
    },
    getRent: async () => ({ positionRent, vaultRent }),
    getLatestBlockhash: async () => ({ blockhash, lastValidBlockHeight }),
    readEscrows: async keys => ({ slot: state.slot, chainTime: state.time,
      accounts: keys.map(key => state.positions.get(String(key)) ?? null) }),
    isBlockhashValid: async hash => hash === blockhash && state.height <= lastValidBlockHeight,
    getFee: async message => fee(message),
    simulateClose: async () => state.supportsClose ? { ok: true } : { ok: false, unsupported: true },
    send: async bytes => {
      state.attempts.push(bytes.toString('base64'))
      state.beforeSend?.()
      if (state.sendMode === 'drop-before') throw new Error('No response before landing')

      const tx = Transaction.from(bytes)
      assert.ok(tx.verifySignatures())
      assert.ok(tx.feePayer.equals(maker.publicKey))
      // A wallet may add compute-budget instructions while signing; they are
      // not part of the escrow terms the fixture checks.
      const escrow = tx.instructions.filter(instruction => !instruction.programId.equals(ComputeBudgetProgram.programId))
      if (escrow[0].programId.equals(program) && escrow[0].data[0] === 4) {
        assert.equal(escrow.length, 5)
        const [close, , longClaim, , shortClaim] = escrow
        const [positionKey, long, short] = close.keys.map(key => key.pubkey)
        const stored = state.positions.get(String(positionKey))
        assert.ok(stored, 'Expected the escrow account to exist')
        const position = decodePosition(stored.data)
        assert.equal(position.status, 'open')
        assert.ok(close.keys[1].isSigner && close.keys[2].isSigner)
        assert.ok(long.equals(position.long) && short.equals(position.short))
        assert.equal(tx.signatures.filter(item => item.signature).length, 2, 'Both participants must sign a close')
        const mark = close.data.readBigUInt64LE(1)
        assert.ok(mark <= ONE_USDC)
        assert.ok(state.time < close.data.readBigInt64LE(9) && state.time < position.end)
        for (const [wallet, instruction, price] of [[long, longClaim, mark], [short, shortClaim, ONE_USDC - mark]]) {
          const expected = claimInstruction(program, positionKey, wallet)
          assert.equal(String(instruction.programId), String(expected.programId))
          assert.deepEqual(instruction.keys.map(key => String(key.pubkey)), expected.keys.map(key => String(key.pubkey)))
          assert.deepEqual(instruction.data, expected.data)
          state.balances.set(String(wallet), balance(wallet) + position.quantity * price)
        }
        state.balances.set(String(position.vault), 0n)
        state.makerLamports -= fee(tx.compileMessage())
        const data = Buffer.from(stored.data)
        data[1] = 4
        data[2] = 3
        data.writeBigUInt64LE(mark, 212)
        data.fill(0, 220, POSITION_LEN)
        state.slot++
        state.positions.set(String(positionKey), { ...stored, data })
        state.status.set(utils.bytes.bs58.encode(tx.signature), 'confirmed')
        if (state.sendMode === 'drop-after') throw new Error('Response lost after landing')
        return
      }
      assert.equal(escrow.length, 3)
      const [createPosition, createVault, open] = escrow
      const created = SystemInstruction.decodeCreateAccount(createPosition)
      const [position, long, short, reference, mint, vault] = open.keys.map(key => key.pubkey)
      assert.ok(created.newAccountPubkey.equals(position) && created.programId.equals(program))
      assert.ok(created.fromPubkey.equals(maker.publicKey) && BigInt(created.lamports) === positionRent)
      assert.ok(open.programId.equals(program) && mint.equals(COLLATERAL) && reference.equals(FED_POOL))
      assert.ok(createVault.keys[1].pubkey.equals(vault))
      assert.equal(open.data[0], 0)
      assert.ok(!state.positions.has(String(position)))

      // Simulate a confirmed escrow result from the submitted instruction's
      // actual bytes. This fixture does not execute the SBF program.
      const quantity = open.data.readBigUInt64LE(2)
      const longDeposit = quantity * open.data.readBigUInt64LE(10)
      const shortDeposit = quantity * ONE_USDC - longDeposit
      assert.ok(balance(long) >= longDeposit && balance(short) >= shortDeposit)
      state.balances.set(String(long), balance(long) - longDeposit)
      state.balances.set(String(short), balance(short) - shortDeposit)
      state.balances.set(String(vault), longDeposit + shortDeposit)
      state.makerLamports -= positionRent + vaultRent + fee(tx.compileMessage())

      const data = Buffer.alloc(POSITION_LEN)
      data.set([1, 1, 0, open.data[1]])
      const declaredResolver = new PublicKey(open.data.subarray(50, 82))
      for (const [index, key] of [long, short, declaredResolver, reference, vault].entries()) data.set(key.toBytes(), 4 + 32 * index)
      open.data.copy(data, 164, 2, 50) // Quantity, price, and four timestamps.
      state.slot++
      state.positions.set(String(position), { owner: program, data })
      state.status.set(utils.bytes.bs58.encode(tx.signature), 'confirmed')
      if (state.sendMode === 'drop-after') throw new Error('Response lost after landing')
    },
    inspectFill: async ({ signature, positionAddress, lastValidBlockHeight: validThrough }) => {
      if (state.inspectDown) throw new Error('Chain status unavailable')
      return { signatureStatus: state.status.get(signature) ?? 'missing', position: state.positions.get(positionAddress) ?? null,
        blockhashExpired: state.height > validThrough, contextSlot: state.slot }
    },
  }

  return { config, maker, resolver, wallet, chain, state, balance, now: () => state.time }
}

module.exports = { createFixtureConfig, createApprovedConfig, curveMarket, createFixture }
