import {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
  type ReactNode,
} from 'react'
import { guestStart, activateToken } from '@/services/auth'
import { setJwt, setApiToken } from '@/lib/api-client'

interface ActivationParams {
  txSig: string
  walletSignature: string
  leagues: number[]
}

interface AuthState {
  jwt: string | null
  apiToken: string | null
  expiresAt: number | null
  subscriptionActivated: boolean
  loading: boolean
  error: string | null
  /** Start a guest session (obtain JWT) */
  login: () => Promise<void>
  /** Clear the current session */
  logout: () => void
  /** Activate API token via on-chain subscription + wallet signature */
  activate: (params: ActivationParams) => Promise<void>
  /** True when JWT is available but API token is not yet activated */
  needsActivation: boolean
}

const AuthContext = createContext<AuthState | null>(null)

const REFRESH_MARGIN_MS = 60_000

export function AuthProvider({ children }: { children: ReactNode }) {
  const [jwt, setJwtState] = useState<string | null>(null)
  const [apiToken, setApiTokenState] = useState<string | null>(null)
  const [expiresAt, setExpiresAt] = useState<number | null>(null)
  const [subscriptionActivated, setSubscriptionActivated] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const login = useCallback(async () => {
    try {
      setLoading(true)
      setError(null)
      const res = await guestStart()
      setJwtState(res.token)
      setExpiresAt(Date.now() + res.expiresIn * 1000)
      setSubscriptionActivated(res.subscriptionActivated)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Auth failed')
    } finally {
      setLoading(false)
    }
  }, [])

  const activate = useCallback(
    async (params: ActivationParams) => {
      try {
        setLoading(true)
        setError(null)
        const res = await activateToken(params)
        setApiTokenState(res.token)
        setApiToken(res.token)
        setSubscriptionActivated(true)
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Activation failed')
      } finally {
        setLoading(false)
      }
    },
    [],
  )

  useEffect(() => {
    login()
  }, [login])

  useEffect(() => {
    if (!expiresAt) return
    const timeout = expiresAt - Date.now() - REFRESH_MARGIN_MS
    if (timeout <= 0) return
    const id = setTimeout(() => login(), timeout)
    return () => clearTimeout(id)
  }, [expiresAt, login])

  const needsActivation = !!jwt && !subscriptionActivated

  const logout = useCallback(() => {
    setJwtState(null)
    setApiTokenState(null)
    setApiToken(null)
    setExpiresAt(null)
    setSubscriptionActivated(false)
    setError(null)
  }, [])

  return (
    <AuthContext.Provider
      value={{
        jwt,
        apiToken,
        expiresAt,
        subscriptionActivated,
        loading,
        error,
        login,
        logout,
        activate,
        needsActivation,
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>')
  return ctx
}
