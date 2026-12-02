import { create } from 'zustand'
import { api } from '../lib/apiClient'
import { browserAccountKey, getBrowserAccount, setBrowserAccount, tokenStore } from '../lib/tokenStore'

export interface AuthUser {
  id: string
  email: string
  name: string
  role: 'admin' | 'manager' | 'participant'
  avatar?: string
  skills: string[]
}

interface AuthResponse {
  accessToken: string
  user: {
    id: string
    email: string
    name: string
    role: string
    avatarUrl: string | null
    skills?: string[]
  }
}

interface ProfileResponse {
  id: string
  email: string
  name: string
  role: string
  avatarUrl: string | null
  skills: string[]
}

interface AuthState {
  user: AuthUser | null
  loading: boolean
  initialized: boolean
  login: (email: string, password: string) => Promise<void>
  signup: (email: string, password: string, name: string) => Promise<void>
  logout: () => Promise<void>
  updateProfile: (updates: Partial<AuthUser>) => Promise<void>
  refreshProfile: () => Promise<void>
  setUser: (user: AuthUser | null) => void
  setLoading: (loading: boolean) => void
  initialize: () => Promise<void>
}

function mapUser(u: AuthResponse['user'] | ProfileResponse): AuthUser {
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    role: u.role as AuthUser['role'],
    avatar: 'avatarUrl' in u ? u.avatarUrl ?? undefined : undefined,
    skills: u.skills ?? [],
  }
}

export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  loading: false,
  initialized: false,

  initialize: async () => {
    // React remounts must not rotate the same refresh cookie concurrently.
    if (get().initialized || get().loading) return
    window.addEventListener('auth:session-expired', handleSessionExpired)
    window.addEventListener('storage', handleAccountStorage)
    window.addEventListener('pageshow', handlePageRestore)
    set({ loading: true })
    try {
      // Try to restore session via refresh token cookie (httpOnly — automatic)
      if (!tokenStore.hasToken()) {
        const refreshed = await tryRefreshSilently()
        if (!refreshed) {
          set({ user: null })
          return
        }
        if (refreshed.user && Array.isArray(refreshed.user.skills)) {
          set({ user: mapUser(refreshed.user) })
          return
        }
      }
      const profile = await api.get<ProfileResponse>('/api/v1/profiles/me')
      const token = tokenStore.getAccessToken()
      if (token) tokenStore.setAccessToken(token, profile.id)
      setBrowserAccount(profile.id)
      set({ user: mapUser(profile) })
    } catch {
      tokenStore.clear()
      set({ user: null })
    } finally {
      set({ initialized: true, loading: false })
    }
  },

  login: async (email: string, password: string) => {
    set({ loading: true })
    try {
      const data = await api.post<AuthResponse>('/api/v1/auth/login', { email, password },
        { skipAuth: true })
      tokenStore.setAccessToken(data.accessToken, data.user.id)
      setBrowserAccount(data.user.id)
      // Older API versions omit skills from the authenticated profile.
      const profile = Array.isArray(data.user.skills) ? data.user : await api.get<ProfileResponse>('/api/v1/profiles/me')
      set({ user: mapUser(profile) })
    } finally {
      set({ loading: false })
    }
  },

  signup: async (email: string, password: string, name: string) => {
    set({ loading: true })
    try {
      const data = await api.post<AuthResponse>('/api/v1/auth/register', { email, name, password },
        { skipAuth: true })
      tokenStore.setAccessToken(data.accessToken, data.user.id)
      setBrowserAccount(data.user.id)
      set({ user: mapUser(data.user) })
    } finally {
      set({ loading: false })
    }
  },

  logout: async () => {
    const userId = get().user?.id
    set({ loading: true })
    try {
      await api.post('/api/v1/auth/logout')
    } finally {
      if (getBrowserAccount() === userId) setBrowserAccount('')
      tokenStore.clear()
      set({ user: null, loading: false })
    }
  },

  updateProfile: async (updates: Partial<AuthUser>) => {
    set({ loading: true })
    try {
      const profile = await api.patch<ProfileResponse>('/api/v1/profiles/me', {
        name: updates.name,
        avatarUrl: updates.avatar,
        skills: updates.skills,
      })
      set({ user: mapUser(profile) })
    } finally {
      set({ loading: false })
    }
  },

  refreshProfile: async () => {
    const { user } = get()
    if (!user) return
    try {
      const profile = await api.get<ProfileResponse>('/api/v1/profiles/me')
      set({ user: mapUser(profile) })
    } catch { /* silent — user stays logged in */ }
  },

  setUser: (user) => set({ user }),
  setLoading: (loading) => set({ loading }),
}))

function handleSessionExpired() {
  tokenStore.clear()
  useAuthStore.setState({ user: null })
}

function checkBrowserAccount(active: string | null) {
  const userId = tokenStore.getUserId() ?? useAuthStore.getState().user?.id
  if (userId && active !== null && active !== userId) handleSessionExpired()
}

function handleAccountStorage(event: StorageEvent) {
  if (event.key === browserAccountKey) checkBrowserAccount(getBrowserAccount())
}

function handlePageRestore(event: PageTransitionEvent) {
  if (event.persisted) checkBrowserAccount(getBrowserAccount())
}

async function tryRefreshSilently(): Promise<AuthResponse | null> {
  try {
    const accountAtStart = getBrowserAccount()
    const BASE_URL = import.meta.env.VITE_API_BASE_URL ?? ''
    const res = await fetch(`${BASE_URL}/api/v1/auth/refresh`, {
      method: 'POST',
      credentials: 'include',
    })
    if (!res.ok) return null
    const session: AuthResponse = await res.json()
    const currentAccount = getBrowserAccount()
    if (currentAccount !== accountAtStart && session.user?.id !== currentAccount) return null
    tokenStore.setAccessToken(session.accessToken, session.user?.id)
    if (session.user) setBrowserAccount(session.user.id)
    return session
  } catch {
    return null
  }
}
