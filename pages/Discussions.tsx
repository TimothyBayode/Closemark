import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowUpRight, Flame, Heart, MessageCircle, Repeat2, Send, Sparkles } from 'lucide-react'
import { PageHeader, PageLayout } from '@/components/layout/page-layout'
import { usePredictMarkets } from '@/hooks/use-predict-markets'
import { MARKET_CATALOG } from '@/lib/market-catalog'
import { cn } from '@/lib/utils'
import { formatOutcomePrice } from '@/utils/format'

const addresses = MARKET_CATALOG.map(market => market.address)

interface DiscussionPost {
  id: string
  author: string
  handle: string
  avatar: string
  time: string
  topic: string
  body: string
  marketSlug?: string
  likes: number
  replies: number
  reposts: number
}

const POSTS: DiscussionPost[] = [
  {
    id: 'p1',
    author: 'Mara Okafor',
    handle: '@marao',
    avatar: 'bg-primary/15 text-primary',
    time: '12m',
    topic: 'Rates',
    body: 'CME FedWatch moved to an 82% chance of a December cut after this morning’s CPI print. The Fed pool here is still quoting 44¢ on YES — that gap is the most interesting trade on the board, not the CPI number itself.',
    marketSlug: 'fed-rate-cut',
    likes: 148,
    replies: 31,
    reposts: 12,
  },
  {
    id: 'p2',
    author: 'Dev Raman',
    handle: '@devr',
    avatar: 'bg-warning/15 text-warning',
    time: '38m',
    topic: 'Crypto',
    body: 'BTC keeps failing at $68k while spot ETF flows stay positive. The Dec. 14 $56,000 pool trades 31¢ YES — the market thinks the top is in for the year, and it is leaning harder than the perp funding suggests.',
    marketSlug: 'bitcoin-december-14',
    likes: 96,
    replies: 18,
    reposts: 7,
  },
  {
    id: 'p3',
    author: 'Priya Shah',
    handle: '@priyashah',
    avatar: 'bg-success/15 text-success',
    time: '1h',
    topic: 'Macro',
    body: 'Jobs report Friday, 13:30 UTC. Every macro pool on Closemark reprices inside the first 90 seconds, and the first marks are usually the worst ones. If you are trading the print, quote the pool before the release and size for slippage.',
    likes: 211,
    replies: 44,
    reposts: 23,
  },
  {
    id: 'p4',
    author: 'Tomas Lind',
    handle: '@tlind',
    avatar: 'bg-danger/15 text-danger',
    time: '2h',
    topic: 'Commodities',
    body: 'Gold printed a new high overnight and the $3,650 pool is still at 48¢. Either the move is already priced, or the pool has not caught up. Reserves say it is thin on the NO side, so I am not chasing this one.',
    marketSlug: 'gold-december-14',
    likes: 64,
    replies: 9,
    reposts: 4,
  },
  {
    id: 'p5',
    author: 'Ana Ruiz',
    handle: '@anaruiz',
    avatar: 'bg-primary/15 text-primary',
    time: '3h',
    topic: 'Solana',
    body: 'Took NO at 56¢ on the Solana $67 pool. With the 1% swap fee I need the mark under 55¢ just to break even, so this is a slow trade, not a scalp. Watching the $64–66 band for the exit.',
    marketSlug: 'solana-december-14',
    likes: 73,
    replies: 14,
    reposts: 5,
  },
  {
    id: 'p6',
    author: 'Jae Kim',
    handle: '@jaek',
    avatar: 'bg-warning/15 text-warning',
    time: '5h',
    topic: 'Crypto',
    body: 'ETH gas under 2 gwei for a third day and the $1,575 pool has barely moved. Low volatility is not a signal by itself — it just means the people who disagree with the mark are not trading yet.',
    marketSlug: 'ethereum-december-14',
    likes: 41,
    replies: 6,
    reposts: 2,
  },
  {
    id: 'p7',
    author: 'Nadia Bauer',
    handle: '@nadiab',
    avatar: 'bg-success/15 text-success',
    time: '7h',
    topic: 'Newcomers',
    body: 'Reminder that YES and NO always add up to about a dollar. Seeing 44/56 is the pool spread, not a fee — the actual swap fee is taken on top. Do the maths before you call a market mispriced.',
    likes: 305,
    replies: 52,
    reposts: 61,
  },
]

const TOPICS = ['Rates', 'Inflation', 'Crypto', 'Commodities', 'Earnings', 'Solana']

function PostCard({ post }: { post: DiscussionPost }) {
  const market = MARKET_CATALOG.find(listing => listing.slug === post.marketSlug)

  return (
    <article className="rounded-xl border border-border bg-surface/50 p-4 transition-colors hover:border-primary/30">
      <div className="flex items-start gap-2.5">
        <span className={cn('flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold', post.avatar)}>
          {post.author.slice(0, 1)}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-foreground">
            {post.author}
            <span className="ml-1.5 font-normal text-muted-foreground">{post.handle}</span>
            <span className="mx-1.5 text-muted-foreground">·</span>
            <span className="font-normal text-muted-foreground">{post.time}</span>
          </p>
          <p className="text-[11px] text-muted-foreground">{post.topic}</p>
        </div>
      </div>

      <p className="mt-3 text-sm leading-relaxed text-foreground/90">{post.body}</p>

      {market && (
        <Link
          to={`/markets/${market.slug}`}
          className="mt-3 inline-flex max-w-full items-center gap-1.5 rounded-md border border-border px-2.5 py-1.5 text-xs text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
        >
          <span className="truncate">{market.title}</span>
          <ArrowUpRight className="size-3.5 shrink-0" aria-hidden />
        </Link>
      )}

      <div className="mt-3 flex items-center gap-6 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5"><MessageCircle className="size-4" aria-hidden />{post.replies}</span>
        <span className="flex items-center gap-1.5"><Repeat2 className="size-4" aria-hidden />{post.reposts}</span>
        <span className="flex items-center gap-1.5"><Heart className="size-4" aria-hidden />{post.likes}</span>
      </div>
    </article>
  )
}

export default function DiscussionsPage() {
  const { markets, loading } = usePredictMarkets(addresses)
  const [draft, setDraft] = useState('')
  const [draftMarket, setDraftMarket] = useState('')
  const [localPosts, setLocalPosts] = useState<DiscussionPost[]>([])

  useEffect(() => {
    const title = document.title
    document.title = 'Discussions · Closemark'
    return () => { document.title = title }
  }, [])

  const priced = useMemo(
    () => MARKET_CATALOG.map(listing => ({ listing, market: markets.get(listing.address) ?? null })),
    [markets],
  )

  const submit = () => {
    const body = draft.trim()
    if (!body) return
    setLocalPosts(posts => [{
      id: `local-${Date.now()}`,
      author: 'You',
      handle: '@you',
      avatar: 'bg-primary/15 text-primary',
      time: 'now',
      topic: 'Your post',
      body,
      marketSlug: draftMarket || undefined,
      likes: 0,
      replies: 0,
      reposts: 0,
    }, ...posts])
    setDraft('')
    setDraftMarket('')
  }

  return (
    <PageLayout>
      <PageHeader />

      <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
        <header className="mb-6">
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Discussions</h1>
          <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
            What traders on Closemark are arguing about — data releases, headlines, liquidity and the prices they think
            each market should be quoting.
          </p>
        </header>

        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
          <div className="space-y-4">
            <section aria-label="Write a post" className="rounded-xl border border-border bg-surface/50 p-4">
              <label htmlFor="discussion-composer" className="text-sm font-medium text-foreground">Share what you are seeing</label>
              <textarea
                id="discussion-composer"
                value={draft}
                onChange={event => setDraft(event.target.value)}
                rows={3}
                maxLength={480}
                placeholder="A release, a headline, a flow — and how you think it moves a market…"
                className="mt-2 w-full resize-none rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:border-border focus:outline-none focus-visible:outline-none"
              />
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                <select
                  value={draftMarket}
                  onChange={event => setDraftMarket(event.target.value)}
                  aria-label="Tag a market"
                  className="h-8 max-w-full cursor-pointer rounded-md border border-border bg-background px-2 text-xs text-muted-foreground focus:border-border focus:outline-none"
                >
                  <option value="">Tag a market (optional)</option>
                  {MARKET_CATALOG.map(listing => (
                    <option key={listing.slug} value={listing.slug}>{listing.label}</option>
                  ))}
                </select>
                <div className="flex items-center gap-3">
                  <span className="font-mono text-[11px] tabular-nums text-muted-foreground">{draft.length}/480</span>
                  <button
                    type="button"
                    onClick={submit}
                    disabled={!draft.trim()}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Send className="size-3.5" aria-hidden /> Post
                  </button>
                </div>
              </div>
              <p className="mt-2 text-[11px] text-muted-foreground">
                Posts stay in this browser session until accounts and a shared discussion feed land.
              </p>
            </section>

            {localPosts.map(post => <PostCard key={post.id} post={post} />)}
            {POSTS.map(post => <PostCard key={post.id} post={post} />)}
          </div>

          <aside className="space-y-3">
            <div className="rounded-xl border border-border bg-surface/50 p-4">
              <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                <Flame className="size-3.5" aria-hidden /> What's moving
              </p>
              <ul className="mt-3 space-y-2.5">
                {priced.map(({ listing, market }) => (
                  <li key={listing.slug}>
                    <Link to={`/markets/${listing.slug}`} className="flex items-center justify-between gap-2 text-sm hover:text-primary">
                      <span className="min-w-0 truncate">{listing.label}</span>
                      <span className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground">
                        {loading && !markets.size ? '…' : formatOutcomePrice(market?.yesPrice ?? null)}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
              <Link to="/markets" className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">
                All markets <ArrowUpRight className="size-3.5" aria-hidden />
              </Link>
            </div>

            <div className="rounded-xl border border-border bg-surface/50 p-4">
              <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                <Sparkles className="size-3.5" aria-hidden /> Topics
              </p>
              <ul className="mt-3 flex flex-wrap gap-1.5">
                {TOPICS.map(topic => (
                  <li key={topic}>
                    <span className="inline-flex rounded-full border border-border px-2.5 py-1 text-xs text-muted-foreground">{topic}</span>
                  </li>
                ))}
              </ul>
            </div>
          </aside>
        </div>
      </div>
    </PageLayout>
  )
}
