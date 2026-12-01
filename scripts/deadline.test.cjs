const assert = require('node:assert/strict')
const { join } = require('node:path')
const { test } = require('node:test')
const { getTransactionDecoder } = require('@solana/kit')
const { AccountLayout, MintLayout, TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync, createAssociatedTokenAccountIdempotentInstruction } = require('@solana/spl-token')
const { Keypair, PublicKey, SystemProgram, Transaction } = require('@solana/web3.js')
const { LiteSVM, FailedTransactionMetadata } = require('litesvm')
const {
  COLLATERAL, PREDICT_PROGRAM, POSITION_LEN, ONE_USDC,
  vaultAccounts, openInstruction, settleInstruction, refundInstruction, claimInstruction, decodePosition,
  calculateTwap, hashObservations,
} = require('./lib/deadline.cjs')

const binary = join(__dirname, '../programs/deadline-escrow/target/deploy/closemark_deadline.so')
const units = value => BigInt(value) * ONE_USDC

function fixture({ shortBalance = 100, referenceCloses = 1_000 } = {}) {
  const svm = new LiteSVM()
  const program = Keypair.generate().publicKey
  const reference = Keypair.generate().publicKey
  const long = Keypair.generate()
  const short = Keypair.generate()
  const position = Keypair.generate()
  const { authority, vault } = vaultAccounts(program, position.publicKey)
  const longAta = getAssociatedTokenAddressSync(COLLATERAL, long.publicKey)
  const shortAta = getAssociatedTokenAddressSync(COLLATERAL, short.publicKey)
  svm.addProgramFromFile(program.toBase58(), binary)
  svm.airdrop(long.publicKey.toBase58(), 100_000_000n)

  function put(address, owner, data) {
    svm.setAccount({ address: address.toBase58(), programAddress: owner.toBase58(), data,
      lamports: svm.minimumBalanceForRentExemption(BigInt(data.length)), executable: false })
  }

  const mint = Buffer.alloc(MintLayout.span)
  MintLayout.encode({ mintAuthorityOption: 0, mintAuthority: PublicKey.default, supply: units(200), decimals: 6,
    isInitialized: true, freezeAuthorityOption: 0, freezeAuthority: PublicKey.default }, mint)
  put(COLLATERAL, TOKEN_PROGRAM_ID, mint)
  for (const [address, owner, balance] of [[longAta, long.publicKey, 100], [shortAta, short.publicKey, shortBalance]]) {
    const data = Buffer.alloc(AccountLayout.span)
    AccountLayout.encode({ mint: COLLATERAL, owner, amount: units(balance), delegateOption: 0, delegate: PublicKey.default,
      state: 1, isNativeOption: 0, isNative: 0n, delegatedAmount: 0n, closeAuthorityOption: 0,
      closeAuthority: PublicKey.default }, data)
    put(address, TOKEN_PROGRAM_ID, data)
  }
  const market = Buffer.alloc(443)
  Buffer.from([219, 190, 213, 55, 0, 227, 198, 154]).copy(market)
  COLLATERAL.toBuffer().copy(market, 48)
  market.writeBigInt64LE(BigInt(referenceCloses), 184)
  put(reference, PREDICT_PROGRAM, market)

  function setTime(time) {
    const clock = svm.getClock()
    clock.unixTimestamp = BigInt(time)
    svm.setClock(clock)
  }

  function send(instructions, extraSigners, errorCode) {
    svm.expireBlockhash()
    const tx = new Transaction({ feePayer: long.publicKey, recentBlockhash: svm.latestBlockhash() }).add(...instructions)
    tx.sign(long, ...extraSigners)
    const result = svm.sendTransaction(getTransactionDecoder().decode(tx.serialize()))
    if (errorCode === undefined) assert.ok(!(result instanceof FailedTransactionMetadata), String(result))
    else {
      assert.ok(result instanceof FailedTransactionMetadata, 'Expected the instruction to be rejected')
      assert.match(result.meta().logs().join('\n'), new RegExp(`custom program error: 0x${errorCode.toString(16)}(?:\\s|$)`))
    }
  }

  const terms = { long: long.publicKey, short: short.publicKey, resolver: long.publicKey, reference,
    quantity: 100n, entry: 600_000n, cutoff: 110, start: 120, end: 130, refundAfter: 150 }
  const initialize = [
    SystemProgram.createAccount({ fromPubkey: long.publicKey, newAccountPubkey: position.publicKey, programId: program,
      lamports: Number(svm.minimumBalanceForRentExemption(BigInt(POSITION_LEN))), space: POSITION_LEN }),
    createAssociatedTokenAccountIdempotentInstruction(long.publicKey, vault, authority, COLLATERAL),
    openInstruction(program, position.publicKey, terms),
  ]
  const state = () => decodePosition(Buffer.from(svm.getAccount(position.publicKey.toBase58()).data))
  const balance = address => Buffer.from(svm.getAccount(address.toBase58()).data).readBigUInt64LE(64)
  const balances = () => [balance(longAta), balance(shortAta), balance(vault)]
  const hash = hashObservations({ test: 'settlement window' })
  return {
    setTime, balances, state,
    open: error => send(initialize, [position, short], error),
    walletBalances: () => [balance(longAta), balance(shortAta)],
    mark: (error, signer = long, price = 520_000n) => send(
      [settleInstruction(program, position.publicKey, signer.publicKey, price, hash)], signer === long ? [] : [signer], error),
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
