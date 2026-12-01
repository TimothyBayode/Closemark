import { predictions, currentUser } from '@/mock'
import type { Prediction, User } from '@/types'

export async function fetchPortfolio(): Promise<{
  predictions: Prediction[]
  currentUser: User
  stats: { totalStaked: number; totalPnl: number; winRate: number }
}> {
  const won = predictions.filter((p) => p.status === 'won')
  const totalStaked = predictions.reduce((s, p) => s + p.stake, 0)
  const totalPnl = won.reduce((s, p) => s + p.potentialReturn - p.stake, 0)
  const total = totalStaked + totalPnl
  const winRate = predictions.length > 0
    ? Math.round((won.length / predictions.length) * 100)
    : 0

  return {
    predictions,
    currentUser,
    stats: { totalStaked, totalPnl, winRate },
  }
}