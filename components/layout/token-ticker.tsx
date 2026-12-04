import { useEffect, useState } from 'react'
import { cn } from '@/lib/utils'
import { fetchSolanaTokenPrices, type TokenPrice } from '@/services/token-prices'

const REFRESH_MS = 60_000
const STALE_AFTER_MS = 5 * 60_000
const USD = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 })
const SMALL_USD = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumSignificantDigits: 4 })
const CHANGE = new Intl.NumberFormat('en-US', { style: 'percent', signDisplay: 'exceptZero', maximumFractionDigits: 2 })

export function TokenTicker() {
  const [prices, setPrices] = useState<TokenPrice[]>([])
  const [unavailable, setUnavailable] = useState(false)

  useEffect(() => {
    let inFlight: AbortController | undefined
    let active = true

    async function refresh() {
      if (document.hidden || inFlight) return
      const request = new AbortController()
      inFlight = request
      const timeout = window.setTimeout(() => request.abort(), 12_000)
      try {
        const quotes = await fetchSolanaTokenPrices(request.signal)
        if (active) {
          setPrices(quotes)
          setUnavailable(false)
        }
      } catch {
        if (active) setUnavailable(true)
      } finally {
        window.clearTimeout(timeout)
        inFlight = undefined
      }
    }

    void refresh()
    const timer = window.setInterval(refresh, REFRESH_MS)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      active = false
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
      inFlight?.abort()
    }
  }, [])

  const delayed = unavailable || prices.some(price => price.updatedAt === null || Date.now() - price.updatedAt > STALE_AFTER_MS)

  return (
    <section aria-label="Solana token prices" className="flex h-11 shrink-0 items-stretch overflow-hidden border-b border-border bg-background/80 backdrop-blur">
      {prices.length ? (
        <>
          <div className="group/ticker @container relative min-w-0 flex-1">
            <div tabIndex={0} aria-label="Scroll token prices" className="h-full overflow-x-auto no-scrollbar focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-ring">
              <div className="flex h-full w-max motion-safe:md:animate-[ticker_45s_linear_infinite] group-hover/ticker:[animation-play-state:paused] group-focus-within/ticker:[animation-play-state:paused]">
                <TokenPrices prices={prices} />
                <TokenPrices prices={prices} duplicate />
              </div>
            </div>
          </div>
          {delayed && <span role="status" className="flex shrink-0 items-center border-l border-border px-3 text-xs text-warning">Delayed</span>}
        </>
      ) : (
        <p role="status" className="flex items-center px-4 text-xs text-muted-foreground">
          {unavailable ? 'Token prices temporarily unavailable' : 'Loading token prices…'}
        </p>
      )}
    </section>
  )
}

function TokenPrices({ prices, duplicate = false }: { prices: TokenPrice[]; duplicate?: boolean }) {
  return (
    <ul aria-hidden={duplicate || undefined} className={cn('min-w-[100cqi] shrink-0', duplicate ? 'hidden motion-safe:md:flex' : 'flex')}>
      {prices.map(token => {
        const price = (token.usd < 1 ? SMALL_USD : USD).format(token.usd)
        const change = token.change24h === null ? null : CHANGE.format(token.change24h / 100)
        const content = (
          <>
            <div aria-hidden className="size-5 shrink-0 overflow-hidden rounded-full bg-muted">
              <img src={`${import.meta.env.BASE_URL}token-logos/${token.id}.png`} alt="" width={20} height={20} decoding="async"
                className="block size-full object-contain" />
            </div>
            <span className="font-semibold text-foreground">{token.symbol}</span>
            <span className="font-mono tabular-nums text-foreground">{price}</span>
            {change !== null && <span aria-label={`24-hour change: ${change}`} className={cn('font-mono text-[11px] tabular-nums',
              !token.change24h ? 'text-muted-foreground' : token.change24h > 0 ? 'text-success' : 'text-danger')}>{change}</span>}
          </>
        )
        const title = `${token.name} · ${price} USD${change === null ? '' : ` · ${change} over 24h`}`
        const row = 'flex h-full items-center justify-center gap-2 whitespace-nowrap px-4 text-xs'
        return (
          <li key={token.id} className="min-w-max flex-1 border-r border-border/60">
            {duplicate ? <div className={row}>{content}</div> : (
              <a href={`https://www.coingecko.com/en/coins/${token.id}`} target="_blank" rel="noreferrer" title={title} className={cn(row, 'hover:bg-card/60')}>
                {content}
              </a>
            )}
          </li>
        )
      })}
    </ul>
  )
}
