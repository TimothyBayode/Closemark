const { randomUUID } = require('node:crypto')
const { PublicKey } = require('@solana/web3.js')
const { ONE_USDC } = require('../../scripts/lib/deadline.cjs')
const { DeadlineError } = require('./errors.cjs')
const { address, walletAddress, uint, isSecond, loadSeries } = require('./series.cjs')
const { hasPricingState, predictEntry } = require('./pricing.cjs')
const { buildOpen, verifiedTraderTransaction, signFill, matchesPosition } = require('./transactions.cjs')
const { createPositionService } = require('./positions.cjs')

const min = (a, b) => a < b ? a : b
const remaining = (amount, used) => amount > used ? amount - used : 0n
const isAmount = value => typeof value === 'bigint' && value >= 0n
const clampEntry = value => value < 1n ? 1n : value > ONE_USDC - 1n ? ONE_USDC - 1n : value
const PREVIEW_MAX_REFERENCE_AGE_SECONDS = 40
const PENDING_CHECK_BATCH = 4
const PENDING_CHECK_INTERVAL_SECONDS = 5
const rpcUnavailable = () => new DeadlineError(503, 'RPC_UNAVAILABLE', 'Could not read current chain state')
const referenceUnavailable = () => new DeadlineError(503, 'REFERENCE_UNAVAILABLE', 'The PREDICT reference is stale, closed, too thin or ends too early')
const quoteExpired = () => new DeadlineError(409, 'QUOTE_EXPIRED', 'The quote can no longer be submitted')
const seriesClosed = () => new DeadlineError(409, 'SERIES_NOT_OPEN', 'The series is not accepting quotes')

async function readChain(read) {
  try {
    return await read()
  } catch {
    throw rpcUnavailable()
  }
}

function fillView({ quote, status, transactionSignature, error }) {
  return { quoteId: quote.quoteId, positionAddress: quote.positionAddress, status, transactionSignature, error }
}

function createDeadlineService({ config: source, maker, chain, store, readEvidence, now = () => Math.floor(Date.now() / 1000) }) {
  const terms = loadSeries(source, maker)
  const { config, program, reference, resolver, maxQuantity, reservationCap, minReserve, prices, makerBuffer,
    maxReferenceAge, binding } = terms
  const fixture = config.status === 'fixture'
  const pilot = config.status === 'approved'
  const live = config.status === 'live'
  if (fixture && (chain?.kind !== 'fixture' || !store)) throw new TypeError('Expected an offline chain fixture and a quote store')
  if (live && (chain?.kind !== 'devnet' || !store)) throw new TypeError('A live series needs a writable devnet connection and a quote store')
  if (pilot && (chain?.kind !== 'devnet-execution' || store?.binding !== binding)) {
    throw new TypeError('Approved terms require a verified devnet executor and a quote store bound to the terms')
  }
  const executable = fixture || pilot || live
  const { schedule, seriesId } = config
  const makerAddress = executable ? maker.publicKey.toBase58() : null
  const entryOpen = at => executable && at < schedule.cutoff - 1
  const referenceFresh = (time, at, maxAge = maxReferenceAge) => isSecond(time) && time <= at && at - time <= maxAge

  function entryPrice(market, side, quantity) {
    if (pilot) return predictEntry(market, side, quantity, makerBuffer)
    if (fixture) return prices[side]
    const mark = market.yesPriceBaseUnits
    return clampEntry(side === 'long' ? mark + makerBuffer : mark - makerBuffer)
  }

  // Run admission, signing and reconciliation in order inside the single local
  // service instance, including checks that share the maker across traders.
  let queue = Promise.resolve()
  const exclusive = work => (...args) => {
    const result = queue.then(() => work(...args))
    queue = result.catch(() => {})
    return result
  }

  function requireSeries(id) {
    if (id !== seriesId) throw new DeadlineError(404, 'SERIES_NOT_FOUND', 'Unknown deadline series')
  }

  function reservations(at, records = store.all()) {
    const book = { collateral: 0n, lamports: 0n, traders: new Set(), minContextSlot: 0 }
    for (const record of records) {
      if (record.status === 'pending' || (record.status === 'quoted' && at < record.quote.expiresAt)) {
        book.collateral += BigInt(record.quote.makerCollateralBaseUnits)
        book.lamports += BigInt(record.makerLamports)
        book.traders.add(record.quote.trader)
      }
      book.minContextSlot = Math.max(book.minContextSlot, record.checkedAtSlot ?? 0)
    }
    return book
  }

  // The trader may never poll again. Check a rotating batch on the next
  // series view or quote, without rebroadcasting or relying on a timer.
  let nextPendingCheckAt = 0
  let pendingCursor = ''
  async function refreshReservations() {
    const at = now()
    const records = store.all()
    if (at < nextPendingCheckAt) return reservations(at, records)

    const pending = records.filter(record => record.status === 'pending')
      .sort((a, b) => a.quote.quoteId.localeCompare(b.quote.quoteId))
    if (!pending.length) return reservations(at, records)

    const pivot = pending.findIndex(record => record.quote.quoteId.localeCompare(pendingCursor) > 0)
    const start = pivot === -1 ? 0 : pivot
    const batch = Array.from({ length: Math.min(pending.length, PENDING_CHECK_BATCH) },
      (_, index) => pending[(start + index) % pending.length])
    // Keep the service queue locked until every check is done, even if a
    // database write fails. Only the existing retry route can send again.
    const checked = await Promise.allSettled(batch.map(reconcile))
    pendingCursor = batch.at(-1).quote.quoteId
    nextPendingCheckAt = now() + PENDING_CHECK_INTERVAL_SECONDS
    const failed = checked.find(check => check.status === 'rejected')
    if (failed) throw failed.reason
    return reservations(now())
  }

  async function marketSample() {
    const market = await readChain(() => chain.readMarket(reference))
    const at = now()
    if (!market?.open || !referenceFresh(market.time, at)
        || !isSecond(market.end) || market.end <= schedule.end || !isAmount(market.minReserveBaseUnits)
        || market.minReserveBaseUnits < minReserve || !isAmount(market.yesPriceBaseUnits) || market.yesPriceBaseUnits > ONE_USDC
        || (pilot && !hasPricingState(market))) {
      throw referenceUnavailable()
    }
    return market
  }

  async function funding(trader, book) {
    const funds = await readChain(() => chain.readFunding({ maker: maker.publicKey, trader, minContextSlot: book.minContextSlot }))
    if (!isAmount(funds?.makerCollateral) || !isAmount(funds.makerLamports)
        || (trader && !isAmount(funds.traderCollateral))) throw rpcUnavailable()
    return funds
  }

  async function rent() {
    const costs = await readChain(() => chain.getRent())
    if (!isAmount(costs?.positionRent) || costs.positionRent > BigInt(Number.MAX_SAFE_INTEGER)
        || !isAmount(costs.vaultRent)) throw rpcUnavailable()
    return costs
  }

  function deposits(side, amount, entry) {
    const long = amount * entry
    const short = amount * (ONE_USDC - entry)
    return side === 'long' ? { trader: long, maker: short } : { trader: short, maker: long }
  }

  function availableSize(market, side, capacity) {
    if (!pilot) return min(maxQuantity, capacity / deposits(side, 1n, entryPrice(market, side, 1n)).maker)
    // The pilot has a small hard size limit. Check exact sizes because the
    // maker's complementary collateral per contract changes with quantity.
    for (let size = maxQuantity; size > 0n; size--) {
      const entry = entryPrice(market, side, size)
      if (entry !== null && deposits(side, size, entry).maker <= capacity) return size
    }
    return 0n
  }

  function requireFunds(funds, traderDeposit, reservedCollateral, reservedLamports) {
    if (funds.traderCollateral < traderDeposit) {
      throw new DeadlineError(409, 'TRADER_UNFUNDED', 'The trader needs more devnet mUSDC in their associated token account')
    }
    if (reservedCollateral > min(reservationCap, funds.makerCollateral) || reservedLamports > funds.makerLamports) {
      throw new DeadlineError(409, 'MAKER_CAPACITY', 'The maker is at capacity for collateral or fees and rent')
    }
  }

  async function getSeries(id) {
    requireSeries(id)
    const view = {
      seriesId, cluster: config.cluster, state: executable ? 'closed' : 'draft',
      escrowProgram: program.toBase58(), referencePool: reference.toBase58(),
      collateralMint: config.collateral.mint, collateralDecimals: config.collateral.decimals,
      schedule: executable ? { ...schedule } : null, resolver: resolver?.toBase58() ?? null,
      maker: makerAddress, feePayer: makerAddress, referenceYesPriceBaseUnits: null, referenceObservedAt: null,
      availableContracts: { long: '0', short: '0' },
    }
    if (!executable && chain?.kind === 'devnet-readonly') {
      // Showing a live reference mark does not create an executable series.
      try {
        const sample = await readChain(() => chain.readMarket(reference))
        if (sample?.open && referenceFresh(sample.time, now(), PREVIEW_MAX_REFERENCE_AGE_SECONDS)
            && isAmount(sample.yesPriceBaseUnits) && sample.yesPriceBaseUnits <= ONE_USDC) {
          view.referenceYesPriceBaseUnits = String(sample.yesPriceBaseUnits)
          view.referenceObservedAt = sample.time
        }
      } catch (error) {
        if (!(error instanceof DeadlineError) || error.status !== 503) throw error
      }
      return view
    }
    if (!entryOpen(now())) return view
    try {
      const book = await refreshReservations()
      if (!entryOpen(now())) return view
      const [market, funds, { positionRent, vaultRent }] = await Promise.all([marketSample(), funding(null, book), rent()])
      const at = now()
      if (!entryOpen(at)) return view
      if (!referenceFresh(market.time, at)) throw referenceUnavailable()
      view.state = 'open'
      view.referenceYesPriceBaseUnits = String(market.yesPriceBaseUnits)
      view.referenceObservedAt = market.time
      const capacity = remaining(min(reservationCap, funds.makerCollateral), book.collateral)
      if (remaining(funds.makerLamports, book.lamports) > positionRent + vaultRent) {
        for (const side of ['long', 'short']) {
          view.availableContracts[side] = String(availableSize(market, side, capacity))
        }
      }
    } catch (error) {
      if (!(error instanceof DeadlineError) || error.status !== 503) throw error
      view.state = 'unavailable'
    }
    return view
  }

  async function quote({ seriesId: id, trader: traderAddress, side, quantity: size }) {
    requireSeries(id)
    if (!entryOpen(now())) throw seriesClosed()
    const trader = walletAddress(traderAddress)
    const quantity = uint(size, maxQuantity)
    if (!trader || trader.equals(resolver) || trader.equals(maker.publicKey)
        || (side !== 'long' && side !== 'short') || !quantity) {
      throw new DeadlineError(400, 'INVALID_REQUEST', 'Expected a distinct trader wallet, long or short, and a valid contract quantity')
    }
    const book = await refreshReservations()
    if (!entryOpen(now())) throw seriesClosed()
    if (book.traders.has(traderAddress)) throw new DeadlineError(429, 'RATE_LIMITED', 'A quote or fill is already active for this trader')

    const [market, funds, latest, { positionRent, vaultRent }] = await Promise.all([
      marketSample(), funding(trader, book), readChain(() => chain.getLatestBlockhash()), rent(),
    ])
    const entry = entryPrice(market, side, quantity)
    if (entry === null) throw new DeadlineError(409, 'SIZE_UNAVAILABLE', 'The reference pool cannot price this side and size; try fewer contracts')
    const costs = deposits(side, quantity, entry)
    if (!address(latest?.blockhash) || !isSecond(latest.lastValidBlockHeight)) throw rpcUnavailable()
    const built = buildOpen({ program, maker: maker.publicKey, trader, resolver, reference, side, quantity, entry, schedule, latest, positionRent })
    const fee = await readChain(() => chain.getFee(built.message))
    if (!isAmount(fee)) throw rpcUnavailable()
    const makerLamports = positionRent + vaultRent + fee
    requireFunds(funds, costs.trader, book.collateral + costs.maker, book.lamports + makerLamports)
    const at = now()
    if (!entryOpen(at)) throw seriesClosed()
    if (!referenceFresh(market.time, at)) throw referenceUnavailable()
    const quote = {
      quoteId: randomUUID(), seriesId, trader: traderAddress, side, quantity: size,
      referenceYesPriceBaseUnits: String(market.yesPriceBaseUnits), entryYesPriceBaseUnits: String(entry),
      traderCollateralBaseUnits: String(costs.trader), makerCollateralBaseUnits: String(costs.maker),
      expiresAt: Math.min(at + config.execution.quoteTtlSeconds, schedule.cutoff - 1),
      lastValidBlockHeight: latest.lastValidBlockHeight, positionAddress: built.positionAddress,
      transactionBase64: built.transactionBase64,
    }
    store.save({ quote, status: 'quoted', makerLamports: String(makerLamports),
      positionSignedBase64: built.positionSignedBase64, blockhash: latest.blockhash, expectedPosition: built.expectedPosition })
    return quote
  }

  async function reconcile(record) {
    let check
    try {
      check = await chain.inspectFill({ signature: record.transactionSignature, positionAddress: record.quote.positionAddress,
        lastValidBlockHeight: record.quote.lastValidBlockHeight })
    } catch {
      return { record, canResend: false }
    }
    if (!check || !Number.isSafeInteger(check.contextSlot) || check.contextSlot < 0) return { record, canResend: false }

    const { signatureStatus, position, blockhashExpired, contextSlot } = check
    const confirmed = signatureStatus === 'confirmed' && matchesPosition(position, program, record.expectedPosition)
    // A finalized non-escrow account cannot be the result of this open.
    // Until finality, even an unexpected account prevents rebroadcast.
    const noEscrow = !position || (position.owner instanceof PublicKey && !position.owner.equals(program))
    const failed = noEscrow && (signatureStatus === 'failed' || (signatureStatus === 'missing' && blockhashExpired))
    if (confirmed || failed) {
      const error = !failed ? null : signatureStatus === 'failed'
        ? { code: 'TRANSACTION_FAILED', message: 'The chain rejected this fill' }
        : { code: 'BLOCKHASH_EXPIRED', message: 'The blockhash expired without a fill' }
      const terminal = { ...record, status: confirmed ? 'confirmed' : 'failed', error, checkedAtSlot: contextSlot }
      store.save(terminal)
      return { record: terminal, canResend: false }
    }
    return { record, canResend: signatureStatus === 'missing' && !position && !blockhashExpired }
  }

  async function send(record) {
    try {
      await chain.send(Buffer.from(record.signedBase64, 'base64'), record.transactionSignature)
    } catch {
      // The RPC may have accepted the transaction before the response was lost.
      // Never turn a transport error into a failed fill or release its budget.
    }
    return (await reconcile(record)).record
  }

  function canSubmit(record, at = now()) {
    return entryOpen(at) && at < record.quote.expiresAt
  }

  async function checkSubmission(record) {
    if (!canSubmit(record)) throw quoteExpired()
    const book = reservations(now())
    const [funds, market, valid] = await Promise.all([
      funding(new PublicKey(record.quote.trader), book), marketSample(), readChain(() => chain.isBlockhashValid(record.blockhash)),
    ])
    const at = now()
    if (!valid || !canSubmit(record, at)) throw quoteExpired()
    if (!referenceFresh(market.time, at)) throw referenceUnavailable()
    requireFunds(funds, BigInt(record.quote.traderCollateralBaseUnits), book.collateral, book.lamports)
  }

  async function fill(quoteId, { signedTransactionBase64 }, trader) {
    if (!executable) throw seriesClosed()
    const record = store.get(quoteId)
    if (!record || (trader && trader !== record.quote.trader)) throw new DeadlineError(404, 'QUOTE_NOT_FOUND', 'Unknown quote')
    const tx = verifiedTraderTransaction(record, signedTransactionBase64)
    if (record.status === 'pending') {
      const checked = await reconcile(record)
      if (checked.canResend && canSubmit(record)) {
        try { await checkSubmission(record) } catch (error) {
          // The original send may still land. Don't release its reservation
          // just because the RPC or funding checks block another broadcast.
          if (error instanceof DeadlineError) return fillView(checked.record)
          throw error
        }
        if (canSubmit(record)) return fillView(await send(record))
      }
      return fillView(checked.record)
    }
    if (record.status !== 'quoted') return fillView(record)
    await checkSubmission(record)

    const pending = { ...record, ...signFill(tx, maker), status: 'pending', error: null }
    store.save(pending) // durable before any broadcast
    return fillView(canSubmit(pending) ? await send(pending) : pending)
  }

  async function getFill(quoteId, trader) {
    const record = executable && store.get(quoteId)
    if (!record || record.status === 'quoted' || (trader && trader !== record.quote.trader)) {
      throw new DeadlineError(404, 'FILL_NOT_FOUND', 'No submission for this quote')
    }
    return fillView(record.status === 'pending' ? (await reconcile(record)).record : record)
  }

  return { getSeries: exclusive(getSeries), quote: exclusive(quote), fill: exclusive(fill), getFill: exclusive(getFill),
    ...createPositionService({ terms, chain, readEvidence }) }
}

module.exports = { createDeadlineService }
