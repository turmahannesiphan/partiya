import { createContext, type ReactNode,useCallback, useContext, useEffect, useState } from 'react'

import { ApiError, authApi } from '../api'
import { setUnauthorizedHandler } from '../api/http'
import type { Me, OnboardingStep } from '../api/types'
import { peekReturn } from '../lib/returnTo'

type AuthState = {
  user: Me | null
  loading: boolean
  setUser: (user: Me | null) => void
  logout: () => Promise<void>
  // перечитать профиль, например после начисления xp
  refresh: () => Promise<void>
}

const AuthContext = createContext<AuthState | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<Me | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    setUnauthorizedHandler(() => setUser(null))
    authApi
      .me()
      .then((res) => setUser(res.user))
      .catch((err) => {
        if (!(err instanceof ApiError && err.status === 401)) console.error(err)
      })
      .finally(() => setLoading(false))
  }, [])

  const logout = useCallback(async () => {
    await authApi.logout().catch(() => {})
    setUser(null)
  }, [])

  const refresh = useCallback(async () => {
    const res = await authApi.me().catch(() => null)
    if (res) setUser(res.user)
  }, [])

  return <AuthContext.Provider value={{ user, loading, setUser, logout, refresh }}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth вне AuthProvider')
  return ctx
}

const STEP_PATHS: Record<OnboardingStep, string> = {
  city: '/onboarding/city',
  interests: '/onboarding/interests',
  tutorial: '/onboarding/tutorial',
  done: '/chats',
}

export function homePath(user: Me | null) {
  return user ? STEP_PATHS[user.onboardingStep] : '/auth'
}

// после входа: если открывали ссылку-приглашение — туда, иначе на обычную стартовую
export function afterLoginPath(user: Me) {
  return (user.onboardingStep === 'done' && peekReturn()) || homePath(user)
}
