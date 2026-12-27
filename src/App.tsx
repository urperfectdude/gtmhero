import { STRATEGY_OPEN } from '@/lib/links'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Navigate, HashRouter, Route, Routes } from 'react-router-dom'
import { AuthProvider } from '@/auth/AuthProvider'
import { AppLayout } from '@/components/AppLayout'
import { LandingPage } from '@/pages/LandingPage'
import { LoginPage } from '@/pages/LoginPage'
import { ResetPasswordPage } from '@/pages/ResetPasswordPage'
import { CalendarPage } from '@/pages/CalendarPage'
import { ContextPage } from '@/pages/ContextPage'
import { OnboardingPage } from '@/pages/OnboardingPage'
import { SettingsPage } from '@/pages/SettingsPage'
import { PrivacyPage } from '@/pages/PrivacyPage'
import { StartPage } from '@/pages/StartPage'
import { StrategyPage } from '@/pages/StrategyPage'
import { StrategiesPage } from '@/pages/StrategiesPage'
import { StrategyStartPage } from '@/pages/StrategyStartPage'

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } },
})

// HashRouter avoids the GitHub Pages SPA-404 problem entirely.
export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <HashRouter>
          <Routes>
            <Route path="/welcome" element={<LandingPage />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/reset-password" element={<ResetPasswordPage />} />
            {/* Public, signed in or out, and outside the onboarding gate. */}
            <Route path="/strategy" element={STRATEGY_OPEN ? <StrategyStartPage /> : <Navigate to="/welcome" replace />} />
            <Route path="/start" element={<StartPage />} />
            <Route path="/strategy/:token" element={<StrategyPage />} />
            <Route path="/privacy" element={<PrivacyPage />} />
            <Route path="/onboarding" element={<OnboardingPage />} />
            <Route element={<AppLayout />}>
              <Route path="/" element={<CalendarPage />} />
              <Route path="/strategies" element={STRATEGY_OPEN ? <StrategiesPage /> : <Navigate to="/" replace />} />
              <Route path="/context" element={<ContextPage />} />
              <Route path="/settings" element={<SettingsPage />} />
            </Route>
          </Routes>
        </HashRouter>
      </AuthProvider>
    </QueryClientProvider>
  )
}
