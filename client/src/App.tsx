import type { ReactNode } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'

import type { OnboardingStep } from './api/types'
import { afterLoginPath, homePath, useAuth } from './auth/AuthContext'
import { ChatProvider } from './chat/ChatContext'
import { Layout } from './components/Layout'
import { rememberReturn } from './lib/returnTo'
import { isStaff } from './lib/roles'
import { AdminPage } from './pages/AdminPage'
import { AuthPage } from './pages/AuthPage'
import { ChatsPage } from './pages/ChatsPage'
import { GamesPage } from './pages/GamesPage'
import { GroupsPage } from './pages/GroupsPage'
import { InvitePage } from './pages/InvitePage'
import { MapPage } from './pages/MapPage'
import { CityStep } from './pages/onboarding/CityStep'
import { InterestsStep } from './pages/onboarding/InterestsStep'
import { TutorialStep } from './pages/onboarding/TutorialStep'
import { PeoplePage } from './pages/PeoplePage'
import { ProfilePage } from './pages/ProfilePage'
import { UserPage } from './pages/UserPage'

const ORDER: OnboardingStep[] = ['city', 'interests', 'tutorial', 'done']

function GuestOnly({ children }: { children: ReactNode }) {
  const { user } = useAuth()
  return user ? <Navigate to={afterLoginPath(user)} replace /> : children
}

// На шаг онбординга можно вернуться назад, но не перепрыгнуть вперёд
function OnboardingRoute({ step, children }: { step: OnboardingStep; children: ReactNode }) {
  const { user } = useAuth()
  if (!user) return <Navigate to="/auth" replace />
  const current = ORDER.indexOf(user.onboardingStep)
  if (user.onboardingStep === 'done' || current < ORDER.indexOf(step)) return <Navigate to={homePath(user)} replace />
  return children
}

function StaffOnly({ children }: { children: ReactNode }) {
  const { user } = useAuth()
  return isStaff(user?.role) ? children : <Navigate to="/chats" replace />
}

function AppRoute() {
  const { user } = useAuth()
  const location = useLocation()
  if (!user) {
    rememberReturn(location.pathname)
    return <Navigate to="/auth" replace />
  }
  if (user.onboardingStep !== 'done') return <Navigate to={homePath(user)} replace />
  return (
    <ChatProvider>
      <Layout />
    </ChatProvider>
  )
}

export function App() {
  const { user, loading } = useAuth()

  if (loading) {
    return (
      <div className="splash">
        <img src="/favicon.svg" alt="" width={56} height={56} />
      </div>
    )
  }

  return (
    <Routes>
      <Route path="/auth" element={<GuestOnly><AuthPage /></GuestOnly>} />
      <Route path="/onboarding/city" element={<OnboardingRoute step="city"><CityStep /></OnboardingRoute>} />
      <Route path="/onboarding/interests" element={<OnboardingRoute step="interests"><InterestsStep /></OnboardingRoute>} />
      <Route path="/onboarding/tutorial" element={<OnboardingRoute step="tutorial"><TutorialStep /></OnboardingRoute>} />
      <Route element={<AppRoute />}>
        <Route path="/chats" element={<ChatsPage />} />
        <Route path="/chats/:id" element={<ChatsPage />} />
        <Route path="/map" element={<MapPage />} />
        <Route path="/games" element={<GamesPage />} />
        <Route path="/games/:id" element={<InvitePage kind="game" />} />
        <Route path="/groups" element={<GroupsPage />} />
        <Route path="/groups/:id" element={<InvitePage kind="group" />} />
        <Route path="/people" element={<PeoplePage />} />
        <Route path="/people/:username" element={<UserPage />} />
        <Route path="/profile" element={<ProfilePage />} />
        <Route path="/admin" element={<StaffOnly><AdminPage /></StaffOnly>} />
      </Route>
      <Route path="*" element={<Navigate to={homePath(user)} replace />} />
    </Routes>
  )
}
