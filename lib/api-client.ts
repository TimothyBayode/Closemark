const BASE_URL = import.meta.env.VITE_TXLINE_BASE_URL ?? 'https://txline.txodds.com'

let _jwt: string | null = null
let _apiToken: string | null = null

export function setJwt(token: string | null) {
  _jwt = token
}

export function setApiToken(token: string | null) {
  _apiToken = token
}

export class ApiError extends Error {
  status: number
  body: unknown

  constructor(status: number, body: unknown) {
    super(`API error ${status}`)
    this.status = status
    this.body = body
  }
}

interface ApiClientOptions {
  method?: string
  headers?: Record<string, string>
  body?: unknown
  /** Skip the X-Api-Token header (e.g. for auth endpoints) */
  skipApiToken?: boolean
}

export async function api<T = unknown>(
  path: string,
  { method = 'GET', headers = {}, body, skipApiToken }: ApiClientOptions = {},
): Promise<T> {
  const url = `${BASE_URL}${path}`

  const h: Record<string, string> = {
    ...headers,
  }

  if (_jwt) {
    h['Authorization'] = `Bearer ${_jwt}`
  }

  if (!skipApiToken) {
    const token = _apiToken ?? import.meta.env.VITE_TXLINE_API_TOKEN ?? ''
    if (token) {
      h['X-Api-Token'] = token
    }
  }

  if (body !== undefined) {
    h['Content-Type'] = 'application/json'
  }

  const res = await fetch(url, {
    method,
    headers: h,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })

  if (!res.ok) {
    let responseBody: unknown
    try {
      responseBody = await res.json()
    } catch {
      responseBody = await res.text().catch(() => null)
    }
    throw new ApiError(res.status, responseBody)
  }

  if (res.status === 204) return undefined as T

  return res.json() as Promise<T>
}
