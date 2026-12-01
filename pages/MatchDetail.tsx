import { useState, useEffect } from 'react'
import { useParams, Navigate } from 'react-router-dom'
import { Loader2 } from 'lucide-react'
import { MatchDetail } from '@/components/match/match-detail'
import { fetchFixtureById } from '@/services'
import { getMatch } from '@/mock'
import type { Match } from '@/types'

export default function MatchDetailPage() {
  const { id } = useParams<{ id: string }>()
  const [match, setMatch] = useState<Match | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    if (!id) return
    setLoading(true)
    fetchFixtureById(id)
      .then((m) => setMatch(m ?? getMatch(id) ?? null))
      .catch(() => setMatch(getMatch(id!) ?? null))
      .finally(() => setLoading(false))
  }, [id])

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    )
  }

  if (!match) return <Navigate to="/matches" replace />

  return <MatchDetail match={match} />
}
