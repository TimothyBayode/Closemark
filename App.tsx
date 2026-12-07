import { lazy, Suspense } from 'react'
import { BrowserRouter, Routes, Route, Navigate, Outlet } from 'react-router-dom'
import { Analytics } from '@vercel/analytics/react'
import { AuthProvider } from '@/contexts/auth-context'
import { WalletProvider } from '@/contexts/wallet-context'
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

const MarketsPage = lazy(() => import('@/pages/Markets'))
const MarketDetailPage = lazy(() => import('@/pages/MarketDetail'))

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <WalletProvider>
          <AppShell>
            <Routes>
              <Route path="/" element={<Navigate to="/markets" replace />} />
              <Route path="/feed" element={<FeedPage />} />
              <Route path="/matches" element={<MatchesPage />} />
              <Route path="/matches/:id" element={<MatchDetailPage />} />
              <Route path="/markets" element={
                <Suspense fallback={<p className="p-6 text-sm text-muted-foreground">Loading markets…</p>}>
                  <Outlet />
                </Suspense>
              }>
                <Route index element={<MarketsPage />} />
                <Route path=":slug" element={<MarketDetailPage />} />
              </Route>
              <Route path="/discussions" element={<DiscussionsPage />} />
              <Route path="/portfolio" element={<PortfolioPage />} />
              <Route path="/leaderboard" element={<LeaderboardPage />} />
              <Route path="/notifications" element={<NotificationsPage />} />
              <Route path="/profile" element={<ProfilePage />} />
              <Route path="/settings" element={<SettingsPage />} />
              <Route path="*" element={<Navigate to="/markets" replace />} />
            </Routes>
          </AppShell>
        </WalletProvider>
      </AuthProvider>
      {import.meta.env.VITE_VERCEL_ANALYTICS === '1' && <Analytics />}
    </BrowserRouter>
  )
}
