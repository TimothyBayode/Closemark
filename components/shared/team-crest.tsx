import type { Team } from '@/types'
import { cn } from '@/lib/utils'

/**
 * A small circular team "crest": a colored ring with the 3-letter code.
 * Purely CSS — no external logo assets required.
 */
export function TeamCrest({
  team,
  size = 'md',
  className,
}: {
  team: Team
  size?: 'sm' | 'md' | 'lg'
  className?: string
}) {
  const dims = {
    sm: 'h-5 w-5 text-[9px]',
    md: 'h-7 w-7 text-[10px]',
    lg: 'h-10 w-10 text-xs',
  }[size]

  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-full border font-semibold tracking-tight',
        dims,
        className,
      )}
      style={{
        backgroundColor: `${team.color}1a`,
        borderColor: `${team.color}55`,
        color: team.color === '#ffffff' || team.color === '#fde100' || team.color === '#febe10' ? '#e5e7eb' : team.color,
      }}
      aria-hidden
    >
      {team.shortName}
    </span>
  )
}
