import { api, setJwt } from '@/lib/api-client'

export interface GuestAuthResponse {
  token: string
  expiresIn: number
  subscriptionActivated: boolean
}

export async function guestStart(): Promise<GuestAuthResponse> {
  const data = await api<GuestAuthResponse>('/auth/guest/start', {
    method: 'POST',
    skipApiToken: true,
  })
  setJwt(data.token)
  return data
}

export interface ActivateTokenRequest {
  txSig: string
  walletSignature: string
  leagues: number[]
}

export interface ActivateTokenResponse {
  token: string
}

export async function activateToken(
  params: ActivateTokenRequest,
): Promise<ActivateTokenResponse> {
  const data = await api<ActivateTokenResponse>('/api/token/activate', {
    method: 'POST',
    body: params,
  })
  return data
}
