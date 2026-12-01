'use client'

import { useEffect, useRef, useState } from 'react'

/**
 * Animates a number from 0 to `end` once, on mount.
 * Used for stat cards to give a subtle "count-up" feel.
 */
export function useCountUp(end: number, duration = 900) {
  const [value, setValue] = useState(0)
  const raf = useRef<number | null>(null)

  useEffect(() => {
    const start = performance.now()
    const tick = (now: number) => {
      const progress = Math.min((now - start) / duration, 1)
      // ease-out cubic
      const eased = 1 - Math.pow(1 - progress, 3)
      setValue(end * eased)
      if (progress < 1) {
        raf.current = requestAnimationFrame(tick)
      }
    }
    raf.current = requestAnimationFrame(tick)
    return () => {
      if (raf.current) cancelAnimationFrame(raf.current)
    }
  }, [end, duration])

  return value
}
