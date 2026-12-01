import { notifications as seed, settlements } from '@/mock'
import type { AppNotification, Settlement } from '@/types'

export async function fetchNotifications(): Promise<AppNotification[]> {
  return seed
}

export async function fetchSettlements(): Promise<Settlement[]> {
  return settlements
}