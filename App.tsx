import { lazy, Suspense } from 'react'
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { Analytics } from '@vercel/analytics/react'
import { AuthProvider } from '@/contexts/auth-context'
import { AppShell } from '@/components/layout/app-shell'
import FeedPage from '@/pages/Feed'
import MatchesPage from '@/pages/Matches'
import MatchDetailPage from '@/pages/MatchDetail'
import DiscussionsPage from '@/pages/Discussions'
import PortfolioPage from '@/pages/Portfolio'
import LeaderboardPage from '@/pages/Leaderboard'
import NotificationsPage from '@/pages/Notifications'
import ProfilePage from '@/pages/Profile'
import SettingsPage from '@/pages/Settings'

const MarketsPage = lazy(async () => {
  // Solana's SDK expects Buffer before its browser bundle is evaluated.
  const { Buffer } = await import('buffer/')
  if (!globalThis.Buffer) Object.assign(globalThis, { Buffer })
  return import('@/pages/Markets')
})

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <AppShell>
          <Routes>
            <Route path="/" element={<FeedPage />} />
            <Route path="/matches" element={<MatchesPage />} />
            <Route path="/matches/:id" element={<MatchDetailPage />} />
            <Route path="/markets" element={
              <Suspense fallback={<p className="p-6 text-sm text-muted-foreground">Loading Fed market…</p>}>
                <MarketsPage />
              </Suspense>
            } />
            <Route path="/discussions" element={<DiscussionsPage />} />
            <Route path="/portfolio" element={<PortfolioPage />} />
            <Route path="/leaderboard" element={<LeaderboardPage />} />
            <Route path="/notifications" element={<NotificationsPage />} />
            <Route path="/profile" element={<ProfilePage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </AppShell>
      </AuthProvider>
      {import.meta.env.PROD && <Analytics />}
    </BrowserRouter>
  )
}
