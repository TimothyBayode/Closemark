import { useEffect, useRef, useState, type RefObject } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Bell, Check, ChevronDown, Copy, LifeBuoy, Loader2, LogOut, Moon, Settings, Sun, User, Wallet, type LucideIcon } from 'lucide-react'
import { useDevnetWallet } from '@/hooks/use-devnet-wallet'
import { useTheme } from '@/hooks/use-theme'
import { cn } from '@/lib/utils'

const circle =
  'flex h-9 w-9 cursor-pointer items-center justify-center rounded-full border border-muted-foreground/30 text-muted-foreground transition-colors hover:border-muted-foreground/60 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring'

const menuItem =
  'flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-2 text-left text-sm text-popover-foreground transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:outline-none'

/** Shows the ends of an address and asterisks across the middle. */
function maskedAddress(value: string) {
  return value.length <= 12 ? value : `${value.slice(0, 4)}****${value.slice(-4)}`
}

/** Closes a popover on an outside click or Escape. */
function useDismiss(ref: RefObject<HTMLDivElement | null>, open: boolean, close: () => void) {
  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) close()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close()
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [ref, open, close])
}

/**
 * Header controls. Until a wallet is connected the only account control is
 * "Connect wallet": no bell, no profile menu, because neither means anything
 * without a trader. Connecting the wallet is the sign-in, and it is shared with
 * the trade tickets, so the rest of the app sees the same account.
 */
export function HeaderActions() {
  const { theme, toggle } = useTheme()
  const navigate = useNavigate()
  const wallet = useDevnetWallet()
  const [accountOpen, setAccountOpen] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(false)
  const accountRef = useRef<HTMLDivElement>(null)
  const pickerRef = useRef<HTMLDivElement>(null)
  const next = theme === 'dark' ? 'light' : 'dark'

  useDismiss(accountRef, accountOpen, () => setAccountOpen(false))
  useDismiss(pickerRef, pickerOpen, () => setPickerOpen(false))

  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), 1600)
    return () => window.clearTimeout(timer)
  }, [copied])

  const copyAddress = async () => {
    const value = wallet.address
    if (!value) return
    let copiedOk = false
    try {
      await navigator.clipboard.writeText(value)
      copiedOk = true
    } catch {
      // Clipboard API can be blocked; fall back to a temporary selection.
      const area = document.createElement('textarea')
      area.value = value
      area.setAttribute('readonly', '')
      area.style.position = 'fixed'
      area.style.opacity = '0'
      document.body.appendChild(area)
      area.select()
      try {
        copiedOk = document.execCommand('copy')
      } catch {
        copiedOk = false
      }
      area.remove()
    }
    if (copiedOk) setCopied(true)
  }

  useEffect(() => {
    if (wallet.connected) setPickerOpen(false)
  }, [wallet.connected])

  const signOut = () => {
    void wallet.disconnect()
    setAccountOpen(false)
    navigate('/markets')
  }

  const connectLabel = wallet.connecting ? 'Connecting…' : wallet.restoring ? 'Reconnecting…' : 'Connect wallet'

  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        onClick={toggle}
        className={cn(circle)}
        aria-label={`Switch to ${next} theme`}
        title={`Switch to ${next} theme`}
        aria-pressed={theme === 'light'}
      >
        {theme === 'dark' ? <Sun className="h-4 w-4" aria-hidden /> : <Moon className="h-4 w-4" aria-hidden />}
      </button>

      {wallet.connected ? (
        <>
          <Link to="/notifications" className={circle} aria-label="Notifications" title="Notifications">
            <Bell className="h-4 w-4" aria-hidden />
          </Link>

          <div ref={accountRef} className="relative flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setAccountOpen((previous) => !previous)}
              className={cn(circle)}
              aria-label="Account"
              title={wallet.address ?? 'Account'}
              aria-haspopup="menu"
              aria-expanded={accountOpen}
            >
              <User className="h-4 w-4" aria-hidden />
            </button>
            <button
              type="button"
              onClick={() => setAccountOpen((previous) => !previous)}
              className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              aria-label="Account menu"
              aria-haspopup="menu"
              aria-expanded={accountOpen}
            >
              <ChevronDown className={cn('h-4 w-4 transition-transform duration-200', accountOpen && 'rotate-180')} aria-hidden />
            </button>

            {accountOpen && (
              <div
                role="menu"
                aria-label="Account"
                className="absolute right-0 top-full z-30 mt-2 w-56 whitespace-normal rounded-lg border bg-popover p-1 text-popover-foreground shadow-lg"
              >
                <div className="px-2.5 py-2">
                  <div className="flex items-center gap-1.5">
                    <p className="min-w-0 truncate font-mono text-sm font-medium text-foreground" title={wallet.address ?? undefined}>
                      {wallet.address ? maskedAddress(wallet.address) : '—'}
                    </p>
                    {wallet.address && (
                      <button
                        type="button"
                        onClick={() => void copyAddress()}
                        aria-label={copied ? 'Address copied' : 'Copy wallet address'}
                        title={copied ? 'Copied' : 'Copy full address'}
                        className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:outline-none"
                      >
                        {copied
                          ? <Check className="h-3.5 w-3.5 text-success" aria-hidden />
                          : <Copy className="h-3.5 w-3.5" aria-hidden />}
                      </button>
                    )}
                  </div>
                </div>
                <div className="my-1 h-px bg-border" role="separator" />
                <MenuLink to="/profile" icon={User} label="Profile" onSelect={() => setAccountOpen(false)} />
                <MenuLink to="/settings" icon={Settings} label="Settings" onSelect={() => setAccountOpen(false)} />
                <a
                  role="menuitem"
                  href="mailto:support@closemark.app?subject=Closemark%20support"
                  className={menuItem}
                  onClick={() => setAccountOpen(false)}
                >
                  <LifeBuoy className="h-4 w-4 text-muted-foreground" aria-hidden />
                  Support
                </a>
                <div className="my-1 h-px bg-border" role="separator" />
                <button type="button" role="menuitem" onClick={signOut} className={cn(menuItem, 'text-danger hover:text-danger')}>
                  <LogOut className="h-4 w-4" aria-hidden />
                  Disconnect wallet
                </button>
              </div>
            )}
          </div>
        </>
      ) : (
        <div ref={pickerRef} className="relative">
          <button
            type="button"
            onClick={() => setPickerOpen((previous) => !previous)}
            disabled={wallet.connecting || wallet.restoring}
            aria-haspopup="menu"
            aria-expanded={pickerOpen}
            className="flex h-9 cursor-pointer items-center gap-2 border border-primary/40 bg-primary/10 px-3.5 text-sm font-medium text-primary transition-colors hover:bg-primary/15 disabled:cursor-progress disabled:opacity-70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {wallet.connecting || wallet.restoring
              ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              : <Wallet className="h-4 w-4" aria-hidden />}
            {connectLabel}
          </button>

          {pickerOpen && (
            <div
              role="menu"
              aria-label="Connect a wallet"
              className="absolute right-0 top-full z-30 mt-2 w-72 whitespace-normal rounded-lg border bg-popover p-1 text-popover-foreground shadow-lg"
            >
              <div className="px-2.5 py-2">
                <p className="text-xs font-semibold text-foreground">Connect a wallet</p>
              </div>

              {wallet.wallets.length === 0 ? (
                <div className="px-2.5 pb-2">
                  <p className="text-xs text-muted-foreground">
                    No Solana wallet detected in this browser. Install one, then refresh this page.
                  </p>
                  <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs">
                    <a href="https://phantom.app/download" target="_blank" rel="noreferrer" className="text-primary hover:underline">
                      Get Phantom
                    </a>
                    <a href="https://backpack.app/downloads" target="_blank" rel="noreferrer" className="text-primary hover:underline">
                      Get Backpack
                    </a>
                  </div>
                </div>
              ) : (
                <ul className="pb-1">
                  {wallet.wallets.map(provider => (
                    <li key={provider.name}>
                      <button
                        type="button"
                        role="menuitem"
                        disabled={wallet.connecting}
                        onClick={() => void wallet.connect(provider)}
                        className={cn(menuItem, 'disabled:cursor-progress disabled:opacity-60')}
                      >
                        {provider.icon
                          ? <img src={provider.icon} alt="" className="size-5 rounded" />
                          : <Wallet className="h-4 w-4 text-muted-foreground" aria-hidden />}
                        <span className="flex-1">{provider.name}</span>
                        {wallet.connecting && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              {wallet.error && <p role="status" className="px-2.5 pb-2 text-xs text-warning">{wallet.error}</p>}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function MenuLink({ to, icon: Icon, label, onSelect }: { to: string; icon: LucideIcon; label: string; onSelect: () => void }) {
  return (
    <Link role="menuitem" to={to} onClick={onSelect} className={menuItem}>
      <Icon className="h-4 w-4 text-muted-foreground" aria-hidden />
      {label}
    </Link>
  )
}
