const { ACCOUNT_SIZE, TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync, unpackAccount, unpackMint } = require('@solana/spl-token')
const { Connection, PublicKey, SYSVAR_CLOCK_PUBKEY, SystemProgram, VersionedTransaction } = require('@solana/web3.js')
const { COLLATERAL, ONE_USDC, POSITION_LEN, PREDICT_PROGRAM } = require('../../scripts/lib/deadline.cjs')
const { COMMITMENT, assertDevnet, predictReader, readPredictMarket } = require('../../scripts/lib/devnet.cjs')
const { isSecond, loadSeriesIdentity, loadApprovedSeries, loadSeries } = require('./series.cjs')

const LOADER = new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111')
const SYSVAR = new PublicKey('Sysvar1111111111111111111111111111111111111')
const FINALIZED = 'finalized'

class DevnetReadError extends Error {}

function asAmount(value) {
  if (!Number.isSafeInteger(value) || value < 0) throw new DevnetReadError('RPC returned an invalid amount')
  return BigInt(value)
}

function requireSlot(slot, min = 0) {
  if (!Number.isSafeInteger(slot) || slot < min) throw new DevnetReadError('RPC returned a stale or invalid slot')
  return slot
}

function defaultConnection() {
  const endpoint = process.env.CLOSEMARK_DEVNET_RPC_URL ?? 'https://api.devnet.solana.com'
  return new Connection(endpoint, {
    commitment: COMMITMENT, disableRetryOnRateLimit: true,
    fetch: (input, options) => fetch(input, { ...options, signal: AbortSignal.timeout(12_000) }),
  })
}

function requireProgram(info, name) {
  if (!info?.executable || !info.owner.equals(LOADER)) throw new DevnetReadError(`${name} is not an executable devnet program`)
}

function spendableCollateral(ata, info, wallet) {
  if (!info) return 0n
  const account = unpackAccount(ata, info, TOKEN_PROGRAM_ID)
  if (!account.owner.equals(wallet) || !account.mint.equals(COLLATERAL)) throw new DevnetReadError('Unexpected mUSDC token account')
  return account.isInitialized && !account.isFrozen ? account.amount : 0n
}

async function createDevnetChain({ config, program, reference }, connection, kind) {
  const execute = kind !== 'devnet-readonly'
  await assertDevnet(connection)
  const { context, value } = await connection.getMultipleAccountsInfoAndContext([program, PREDICT_PROGRAM, COLLATERAL], { commitment: COMMITMENT })
  const identitySlot = requireSlot(context.slot)
  requireProgram(value[0], 'Closemark escrow')
  requireProgram(value[1], 'PREDICT')
  const mint = unpackMint(COLLATERAL, value[2], TOKEN_PROGRAM_ID)
  if (!mint.isInitialized || mint.decimals !== config.collateral.decimals) throw new DevnetReadError('Expected an initialized six-decimal devnet mUSDC mint')
  const predict = predictReader(connection)
  const confirmedRead = { commitment: COMMITMENT, minContextSlot: identitySlot }

  async function readMarket(pool = reference) {
    if (!reference.equals(pool)) throw new DevnetReadError('The requested pool is not the configured Fed reference')
    const sample = await readPredictMarket(predict, reference, { minContextSlot: identitySlot })
    if (!isSecond(sample.time) || !isSecond(sample.end)) throw new DevnetReadError('The PREDICT pool timestamps are invalid')
    let yesPriceBaseUnits = null
    if (sample.open) {
      if (!Number.isFinite(sample.price) || sample.price < 0 || sample.price > 1) throw new DevnetReadError('The PREDICT YES price is invalid')
      yesPriceBaseUnits = BigInt(Math.round(sample.price * Number(ONE_USDC)))
    }
    return { ...sample, yesPriceBaseUnits, minReserveBaseUnits: asAmount(sample.minReserve) }
  }

  async function readFunding({ maker, trader, minContextSlot = 0 }) {
    const makerAta = getAssociatedTokenAddressSync(COLLATERAL, maker)
    const traderAta = trader && getAssociatedTokenAddressSync(COLLATERAL, trader)
    const keys = traderAta ? [maker, makerAta, traderAta] : [maker, makerAta]
    const min = Math.max(identitySlot, requireSlot(minContextSlot))
    const { context, value: [payer, makerTokens, traderTokens] } = await connection.getMultipleAccountsInfoAndContext(keys,
      { commitment: COMMITMENT, minContextSlot: min })
    requireSlot(context.slot, min)
    if (payer && (!payer.owner.equals(SystemProgram.programId) || payer.data.length !== 0 || payer.executable)) {
      throw new DevnetReadError('The maker fee payer must be a plain system wallet')
    }
    return {
      makerLamports: payer ? asAmount(payer.lamports) : 0n,
      makerCollateral: spendableCollateral(makerAta, makerTokens, maker),
      traderCollateral: traderAta ? spendableCollateral(traderAta, traderTokens, trader) : 0n,
    }
  }

  async function getRent() {
    const [position, vault] = await Promise.all([POSITION_LEN, ACCOUNT_SIZE].map(size => connection.getMinimumBalanceForRentExemption(size, COMMITMENT)))
    return { positionRent: asAmount(position), vaultRent: asAmount(vault) }
  }

  async function getLatestBlockhash() {
    const { context, value } = await connection.getLatestBlockhashAndContext(confirmedRead)
    requireSlot(context.slot, identitySlot)
    return value
  }

  async function isBlockhashValid(blockhash) {
    const { context, value } = await connection.isBlockhashValid(blockhash, confirmedRead)
    requireSlot(context.slot, identitySlot)
    return value
  }

  async function getFee(message) {
    const { context, value } = await connection.getFeeForMessage(message, COMMITMENT)
    requireSlot(context.slot, identitySlot)
    return value === null ? null : asAmount(value)
  }

  async function readEscrows(positions, { commitment = FINALIZED, minContextSlot = 0 } = {}) {
    if (commitment !== FINALIZED && commitment !== COMMITMENT) throw new DevnetReadError('Invalid escrow commitment')
    const min = Math.max(requireSlot(minContextSlot), commitment === COMMITMENT ? identitySlot : 0)
    const { context, value } = await connection.getMultipleAccountsInfoAndContext([...positions, SYSVAR_CLOCK_PUBKEY],
      { commitment, minContextSlot: min })
    const slot = requireSlot(context.slot, min)
    const clock = value.at(-1)
    // Use the same bank's Clock that governs settle/refund, not the device's
    // clock or a getBlockTime estimate for a different slot.
    if (value.length !== positions.length + 1 || !clock?.owner.equals(SYSVAR) || clock.executable || clock.data.length !== 40) {
      throw new DevnetReadError('RPC did not return a valid Clock sysvar')
    }
    const chainTime = Number(clock.data.readBigInt64LE(32))
    if (!isSecond(chainTime)) throw new DevnetReadError('RPC returned an invalid chain time')
    return { slot, chainTime, accounts: value.slice(0, -1) }
  }

  async function inspectFill({ signature, positionAddress, lastValidBlockHeight }) {
    const positionKey = new PublicKey(positionAddress)
    requireSlot(lastValidBlockHeight, 1)
    async function readSignature(min = 0) {
      const { context, value: [status] } = await connection.getSignatureStatuses([signature], { searchTransactionHistory: true })
      const slot = requireSlot(context.slot, Math.max(identitySlot, min))
      if (status) {
        requireSlot(status.slot)
        if (status.slot > slot) throw new DevnetReadError('RPC returned an inconsistent signature slot')
      }
      return { status, slot }
    }
    async function readPosition(commitment, minContextSlot) {
      const { context, value } = await connection.getAccountInfoAndContext(positionKey, { commitment, minContextSlot })
      return { position: value, contextSlot: requireSlot(context.slot, minContextSlot) }
    }

    let signatureRead = await readSignature()
    let expiredAtSlot = null
    if (!signatureRead.status) {
      const root = await connection.getEpochInfo(FINALIZED)
      if (requireSlot(root.blockHeight) > lastValidBlockHeight) {
        expiredAtSlot = requireSlot(root.absoluteSlot)
        // Recheck history after observing finality. The first read could have
        // missed a transaction that landed before the blockhash expired.
        signatureRead = await readSignature(expiredAtSlot)
      }
    }

    const { status, slot } = signatureRead
    if (status) {
      if (status.err === null && (status.confirmationStatus === FINALIZED || (!execute && status.confirmationStatus === COMMITMENT))) {
        // Keep the maker reservation until the open and its balance changes
        // are final. A merely confirmed signature is pending for execution.
        return { signatureStatus: 'confirmed', blockhashExpired: false,
          ...await readPosition(execute ? FINALIZED : COMMITMENT, execute ? status.slot : Math.max(identitySlot, status.slot)) }
      }
      if (status.err != null && status.confirmationStatus === FINALIZED) {
        return { signatureStatus: 'failed', blockhashExpired: false, ...await readPosition(FINALIZED, status.slot) }
      }
      return { signatureStatus: 'pending', blockhashExpired: false, position: null, contextSlot: slot }
    }
    const observed = expiredAtSlot === null ? await readPosition(COMMITMENT, identitySlot) : await readPosition(FINALIZED, expiredAtSlot)
    return { signatureStatus: 'missing', ...observed, blockhashExpired: expiredAtSlot !== null }
  }

  const reads = { identitySlot, readMarket, readFunding, getRent, getLatestBlockhash, isBlockhashValid, getFee, readEscrows, inspectFill }
  if (!execute) return Object.freeze({ kind, ...reads })

  async function send(bytes, expectedSignature) {
    if (!Buffer.isBuffer(bytes) || bytes.length === 0 || bytes.length > 1232) throw new DevnetReadError('Expected legacy transaction bytes')
    const signature = await connection.sendRawTransaction(bytes, {
      skipPreflight: false, preflightCommitment: COMMITMENT, maxRetries: 0, minContextSlot: identitySlot,
    })
    if (signature !== expectedSignature) throw new DevnetReadError('RPC returned an unexpected fill signature')
  }

  /**
   * Preflights an early close without signatures. A deployed program that has
   * no `close` instruction rejects the tag, which is reported as `unsupported`
   * so the service can say so instead of handing the trader a doomed
   * transaction.
   */
  async function simulateClose(transactionBase64) {
    // web3.js accepts simulation options through VersionedTransaction, which
    // also deserializes legacy messages without changing the signed bytes.
    const tx = VersionedTransaction.deserialize(Buffer.from(transactionBase64, 'base64'))
    const { context, value } = await connection.simulateTransaction(tx, {
      ...confirmedRead, sigVerify: false,
    })
    requireSlot(context.slot, identitySlot)
    if (!value.err) return { ok: true }
    const [index, detail] = Array.isArray(value.err.InstructionError) ? value.err.InstructionError : []
    return { ok: false, unsupported: index === 0 && detail === 'InvalidInstructionData' }
  }

  return Object.freeze({ kind, ...reads, send, simulateClose })
}

async function createDevnetReader({ config, connection = defaultConnection() }) {
  return createDevnetChain(loadSeriesIdentity(config), connection, 'devnet-readonly')
}

async function createDevnetExecutor({ config, connection = defaultConnection() }) {
  return createDevnetChain(loadApprovedSeries(config), connection, 'devnet-execution')
}

async function createLiveDevnetExecutor({ config, maker, connection = defaultConnection() }) {
  if (config?.status !== 'live') throw new TypeError('The existing live mount requires live terms, not approved pilot terms')
  return createDevnetChain(loadSeries(config, maker), connection, 'devnet')
}

module.exports = { defaultConnection, createDevnetReader, createDevnetExecutor, createLiveDevnetExecutor, DevnetReadError }
