import { useParams, Navigate } from 'react-router-dom'
import { MatchDetail } from '@/components/match/match-detail'
import { getMatch } from '@/mock'

export default function MatchDetailPage() {
  const { id } = useParams<{ id: string }>()
  const match = id ? getMatch(id) : undefined

  if (!match) return <Navigate to="/matches" replace />

  return <MatchDetail match={match} />
}
