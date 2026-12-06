const assert = require('node:assert/strict')
const { test } = require('node:test')
const { AnchorProvider, Wallet } = require('@anchor-lang/core')
const { PmAmmClient } = require('@pm-amm/sdk')
const { getAssociatedTokenAddressSync } = require('@solana/spl-token')
const { ComputeBudgetProgram, Connection, Keypair, SystemProgram, Transaction } = require('@solana/web3.js')
const { COLLATERAL, FED_POOL, PREDICT_PROGRAM } = require('./lib/deadline.cjs')

async function spotSwap(direction) {
  const trader = Keypair.generate()
  const connection = new Connection('http://127.0.0.1:1')
  const client = PmAmmClient.fromProvider(new AnchorProvider(connection, new Wallet(trader)), PREDICT_PROGRAM, COLLATERAL)
  client.fetchMarket = async () => ({ authority: Keypair.generate().publicKey, collateralMint: COLLATERAL })
  // Let the SDK build its real ATA setup and swap without hitting an RPC.
  const missing = [client.yesMint(FED_POOL), client.noMint(FED_POOL)]
    .map(mint => getAssociatedTokenAddressSync(mint, trader.publicKey))
  connection.getAccountInfo = async key => missing.some(address => address.equals(key)) ? null : {}
  client.sendIxs = async instructions => new Transaction({
    feePayer: trader.publicKey, recentBlockhash: Keypair.generate().publicKey.toBase58(),
  }).add(...instructions)
  return { trader, transaction: await client.send.swap(FED_POOL, direction, 1_000_000, 500_000) }
}

function withWalletFees(transaction) {
  const walletCopy = Transaction.from(transaction.serialize({ requireAllSignatures: false }))
  walletCopy.instructions = [
    ComputeBudgetProgram.setComputeUnitLimit({ units: 225_000 }),
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 500 }),
    ...walletCopy.instructions.filter(ix => !ix.programId.equals(ComputeBudgetProgram.programId)),
  ]
  return walletCopy
}

test('YES and NO buys and sells accept a wallet fee rewrite with ATA setup', async () => {
  const { preservesLegacyMessage } = await import('../lib/legacy-wallet-transaction.ts')
  for (const direction of ['usdcToYes', 'usdcToNo', 'yesToUsdc', 'noToUsdc']) {
    const { trader, transaction } = await spotSwap(direction)
    const message = transaction.serializeMessage()
    const walletCopy = withWalletFees(transaction)
    walletCopy.sign(trader)
    const returned = Transaction.from(walletCopy.serialize())

    // The ATA owner is also the fee payer. Only the compiled message reflects
    // that permission on both occurrences, which caused the false mismatch.
    assert.equal(transaction.instructions[1].keys[2].isSigner, false)
    assert.equal(returned.instructions[2].keys[2].isSigner, true)
    assert.notDeepEqual(returned.serializeMessage(), message)
    assert.ok(preservesLegacyMessage(message, returned), direction)
    assert.ok(returned.verifySignatures())
  }
})

test('a wallet fee rewrite cannot hide changes to a swap or its approved accounts', async () => {
  const { preservesLegacyMessage } = await import('../lib/legacy-wallet-transaction.ts')
  const { trader, transaction } = await spotSwap('usdcToYes')
  const message = transaction.serializeMessage()
  const other = Keypair.generate().publicKey
  const changes = {
    'minimum output': tx => { tx.instructions.at(-1).data.writeBigUInt64LE(1n, tx.instructions.at(-1).data.length - 8) },
    'ATA recipient': tx => { tx.instructions[2].keys[2].pubkey = other },
    'account permissions': tx => { tx.instructions[2].keys[4].isWritable = true },
    'fee payer': tx => { tx.feePayer = other },
    'blockhash': tx => { tx.recentBlockhash = other.toBase58() },
    'extra instruction': tx => { tx.add(SystemProgram.transfer({ fromPubkey: trader.publicKey, toPubkey: other, lamports: 1 })) },
  }
  for (const [label, change] of Object.entries(changes)) {
    const walletCopy = withWalletFees(transaction)
    change(walletCopy)
    const returned = Transaction.from(walletCopy.serialize({ requireAllSignatures: false }))
    assert.equal(preservesLegacyMessage(message, returned), false, label)
  }
})
