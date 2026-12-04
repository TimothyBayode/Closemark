import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Bell, ChevronDown, LifeBuoy, LogOut, Moon, Settings, Sun, User, type LucideIcon } from 'lucide-react'
import { useAuth } from '@/contexts/auth-context'
import { useTheme } from '@/hooks/use-theme'
import { cn } from '@/lib/utils'

const circle =
  'flex h-9 w-9 cursor-pointer items-center justify-center rounded-full border border-muted-foreground/30 text-muted-foreground transition-colors hover:border-muted-foreground/60 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring'

const menuItem =
  'flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-2 text-left text-sm text-popover-foreground transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:outline-none'

/** Theme, notifications and account shortcuts shown at the right of every page header. */
export function HeaderActions() {
  const { theme, toggle } = useTheme()
  const { logout } = useAuth()
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  const next = theme === 'dark' ? 'light' : 'dark'

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const signOut = () => {
    logout()
    setOpen(false)
    navigate('/')
  }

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
      <Link to="/notifications" className={circle} aria-label="Notifications" title="Notifications">
        <Bell className="h-4 w-4" aria-hidden />
      </Link>

      <div ref={menuRef} className="relative flex items-center gap-1.5">
        <Link to="/profile" className={circle} aria-label="Profile" title="Profile">
          <User className="h-4 w-4" aria-hidden />
        </Link>
        <button
          type="button"
          onClick={() => setOpen((previous) => !previous)}
          className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          aria-label="Account menu"
          aria-haspopup="menu"
          aria-expanded={open}
        >
          <ChevronDown className={cn('h-4 w-4 transition-transform duration-200', open && 'rotate-180')} aria-hidden />
        </button>

        {open && (
          <div
            role="menu"
            aria-label="Account"
            className="absolute right-0 top-full z-30 mt-2 w-44 rounded-lg border bg-popover p-1 text-popover-foreground shadow-lg"
          >
            <MenuLink to="/profile" icon={User} label="Profile" onSelect={() => setOpen(false)} />
            <MenuLink to="/settings" icon={Settings} label="Settings" onSelect={() => setOpen(false)} />
            <a
              role="menuitem"
              href="mailto:support@closemark.app?subject=Closemark%20support"
              className={menuItem}
              onClick={() => setOpen(false)}
            >
              <LifeBuoy className="h-4 w-4 text-muted-foreground" aria-hidden />
              Support
            </a>
            <div className="my-1 h-px bg-border" role="separator" />
            <button type="button" role="menuitem" onClick={signOut} className={cn(menuItem, 'text-danger hover:text-danger')}>
              <LogOut className="h-4 w-4" aria-hidden />
              Log out
            </button>
          </div>
        )}
      </div>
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
