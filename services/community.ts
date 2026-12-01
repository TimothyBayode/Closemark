import { posts, users } from '@/mock'
import type { CommunityPost, User } from '@/types'

export async function fetchCommunity(): Promise<{
  posts: CommunityPost[]
  users: User[]
}> {
  return { posts, users }
}