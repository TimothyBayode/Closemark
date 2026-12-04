import { useEffect, useId, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { LineChart } from 'lucide-react'
import { useMarketHistory } from '@/hooks/use-market-history'
import type { MarketSample } from '@/lib/market-history'

const HEIGHT = 264
const PAD = { top: 22, right: 56, bottom: 24, left: 8 }
/** A longer silence than this is drawn as a gap, not as movement. */
const MAX_GAP_SECONDS = 90

const cents = (baseUnits: number) => `${(baseUnits / 10_000).toFixed(2)}¢`

const lastOf = <T,>(items: T[]): T | undefined => (items.length ? items[items.length - 1] : undefined)

function timeLabel(seconds: number, span: number) {
  const date = new Date(seconds * 1_000)
  if (span > 36 * 3_600) {
    return date.toLocaleString('en-GB', { timeZone: 'UTC', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
  }
  return date.toLocaleTimeString('en-GB', { timeZone: 'UTC', hour: '2-digit', minute: '2-digit' })
}

interface Point { x: number; y: number; sample: MarketSample }

/**
 * Confirmed PREDICT mark history for one pool. It plots only what the sampler
 * read: no interpolated fills, no synthetic volume, and a visible gap whenever
 * sampling stopped. The line is the reference mark, not an executable entry.
 */
export function MarketChart({ pool, className }: { pool: string; className?: string }) {
  const { history, error, loading } = useMarketHistory(pool)
  const containerRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [hovered, setHovered] = useState<Point | null>(null)
  const gradientId = `mark-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`

  useEffect(() => {
    const node = containerRef.current
    if (!node) return
    const observer = new ResizeObserver(entries => {
      setWidth(Math.round(entries[0]?.contentRect.width ?? 0))
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  const samples = history?.samples ?? []
  const last = lastOf(samples) ?? null

  const geometry = useMemo(() => {
    if (width <= 0 || samples.length === 0) return null
    const innerWidth = Math.max(width - PAD.left - PAD.right, 10)
    const innerHeight = HEIGHT - PAD.top - PAD.bottom
    const first = samples[0].t
    const lastTime = lastOf(samples)!.t
    const span = Math.max(lastTime - first, 1)

    const values = samples.map(sample => sample.p)
    let min = Math.min(...values)
    let max = Math.max(...values)
    // Keep a flat line from filling the whole panel with noise.
    if (max - min < 2_000) {
      const middle = (max + min) / 2
      min = middle - 1_000
      max = middle + 1_000
    }
    const room = (max - min) * 0.14
    min = Math.max(min - room, 0)
    max = Math.min(max + room, 1_000_000)
    const range = Math.max(max - min, 1)

    const xFor = (time: number) => PAD.left + (samples.length === 1 ? innerWidth / 2 : ((time - first) / span) * innerWidth)
    const yFor = (price: number) => PAD.top + (1 - (price - min) / range) * innerHeight
    const points: Point[] = samples.map(sample => ({ x: xFor(sample.t), y: yFor(sample.p), sample }))

    const segments: Point[][] = []
    let current: Point[] = []
    for (const point of points) {
      const previous = lastOf(current)
      if (previous && point.sample.t - previous.sample.t > MAX_GAP_SECONDS) {
        segments.push(current)
        current = []
      }
      current.push(point)
    }
    if (current.length) segments.push(current)

    const baseline = HEIGHT - PAD.bottom
    const shapes = segments.filter(segment => segment.length > 0).map(segment => {
      const line = segment.map((point, index) => `${index === 0 ? 'M' : 'L'}${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(' ')
      const firstX = segment[0].x.toFixed(1)
      const lastX = lastOf(segment)!.x.toFixed(1)
      return { line, area: `${line} L${lastX},${baseline} L${firstX},${baseline} Z` }
    })

    const yTicks = Array.from({ length: 4 }, (_, index) => {
      const price = min + (range * index) / 3
      return { price, y: yFor(price) }
    })
    const xTicks = Array.from({ length: 4 }, (_, index) => {
      const time = first + (span * index) / 3
      return { time, x: xFor(time) }
    })

    return { points, shapes, yTicks, xTicks, min, max, span }
  }, [samples, width])

  const onPointerMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (!geometry || geometry.points.length === 0) return
    const rect = event.currentTarget.getBoundingClientRect()
    const x = event.clientX - rect.left
    let nearest = geometry.points[0]
    for (const point of geometry.points) {
      if (Math.abs(point.x - x) < Math.abs(nearest.x - x)) nearest = point
    }
    setHovered(nearest)
  }

  const summary = samples.length > 1
    ? `PREDICT YES mark from ${cents(geometry?.min ?? samples[0].p)} to ${cents(geometry?.max ?? lastOf(samples)!.p)} across ${samples.length} confirmed samples.`
    : 'Price history is still collecting confirmed samples.'

  return (
    <section aria-labelledby="market-chart-title" className={className}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="market-chart-title" className="flex items-center gap-2 text-sm font-semibold">
            <LineChart className="size-4 text-primary" aria-hidden /> Price history
          </h2>
          <p className="mt-1 max-w-xl text-xs text-muted-foreground">
            PREDICT reference mark from confirmed devnet reads. Sampled roughly every 15 seconds, never filled in across a gap — and not an executable entry price.
          </p>
        </div>
        <div className="text-right">
          <p className="font-mono text-lg font-semibold">{last ? cents(last.p) : '—'}</p>
          <p className="text-[11px] text-muted-foreground">
            {last ? `${samples.length} samples · last at ${timeLabel(last.t, 0)} UTC` : 'waiting for the first sample'}
          </p>
        </div>
      </div>

      <div ref={containerRef} className="relative mt-4">
        {width > 0 && geometry && (
          <svg
            width={width}
            height={HEIGHT}
            role="img"
            aria-label={summary}
            className="block select-none"
            onPointerMove={onPointerMove}
            onPointerLeave={() => setHovered(null)}
          >
            <defs>
              <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="currentColor" className="text-success" stopOpacity="0.30" />
                <stop offset="100%" stopColor="currentColor" className="text-success" stopOpacity="0.02" />
              </linearGradient>
            </defs>

            {geometry.yTicks.map(tick => (
              <g key={`y-${tick.price.toFixed(0)}`}>
                <line x1={PAD.left} x2={width - PAD.right} y1={tick.y} y2={tick.y} className="stroke-border/60" strokeWidth={1} />
                <text x={width - PAD.right + 8} y={tick.y} dominantBaseline="middle" className="fill-muted-foreground text-[10px]">
                  {cents(tick.price)}
                </text>
              </g>
            ))}

            {geometry.xTicks.map(tick => (
              <text key={`x-${tick.time}`} x={tick.x} y={HEIGHT - 6} textAnchor={tick.x < 24 ? 'start' : tick.x > width - PAD.right - 24 ? 'end' : 'middle'} className="fill-muted-foreground text-[10px]">
                {timeLabel(tick.time, geometry.span)} UTC
              </text>
            ))}

            {geometry.shapes.map((shape, index) => (
              <g key={`shape-${index}`}>
                <path d={shape.area} fill={`url(#${gradientId})`} stroke="none" />
                <path d={shape.line} fill="none" className="stroke-success" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
              </g>
            ))}

            {last && <circle cx={lastOf(geometry.points)!.x} cy={lastOf(geometry.points)!.y} r={3.5} className="fill-success stroke-background" strokeWidth={2} />}

            {hovered && (
              <>
                <line x1={hovered.x} x2={hovered.x} y1={PAD.top} y2={HEIGHT - PAD.bottom} className="stroke-muted-foreground/50" strokeDasharray="3 3" />
                <circle cx={hovered.x} cy={hovered.y} r={4} className="fill-success stroke-background" strokeWidth={2} />
              </>
            )}
          </svg>
        )}

        {hovered && width > 0 && (
          <div
            className="pointer-events-none absolute top-0 z-10 -translate-x-1/2 rounded-md border bg-popover px-2 py-1 text-[11px] shadow-sm"
            style={{ left: Math.min(Math.max(hovered.x, 76), width - 76) }}
          >
            <span className="font-mono font-medium">{cents(hovered.sample.p)}</span>
            <span className="ml-2 text-muted-foreground">{timeLabel(hovered.sample.t, 0)} UTC · slot {hovered.sample.slot.toLocaleString('en-US')}</span>
          </div>
        )}

        {samples.length < 2 && (
          <div className="absolute inset-0 flex items-center justify-center">
            <p className="max-w-sm px-6 text-center text-xs text-muted-foreground">
              {error
                ? error
                : loading
                  ? 'Reading the first confirmed sample…'
                  : history?.warning
                    ? history.warning
                    : 'History starts now. Each confirmed sample adds a point; the chart does not backfill movement it did not observe.'}
            </p>
          </div>
        )}
      </div>

      {history?.warning && samples.length >= 1 && (
        <p role="status" className="mt-3 text-xs text-warning">{history.warning}</p>
      )}
      {!history?.warning && error && samples.length >= 1 && (
        <p role="status" className="mt-3 text-xs text-warning">{error}</p>
      )}
    </section>
  )
}
