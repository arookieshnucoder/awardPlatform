/**
 * Thin fetch wrapper over the Spring Boot REST API.
 * - Injects Authorization: Bearer header from the in-memory token store
 * - Handles 401 → attempts token refresh → retries once
 * - Returns typed responses or throws ApiError
 */

import { tokenStore } from './tokenStore'

const BASE_URL = import.meta.env.VITE_API_BASE_URL ?? ''

export class ApiError extends Error {
  readonly status: number
  readonly title: string
  readonly mediaType?: string

  constructor(
    status: number,
    title: string,
    message: string,
    mediaType?: string,
  ) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.title = title
    this.mediaType = mediaType
  }
}

type RequestOptions = Omit<RequestInit, 'body'> & {
  body?: unknown
  skipAuth?: boolean
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { body, skipAuth, ...rest } = options
  const multipart = body instanceof FormData

  const headers: Record<string, string> = {
    ...(multipart ? {} : { 'Content-Type': 'application/json' }),
    ...(rest.headers as Record<string, string>),
  }

  if (!skipAuth) {
    const token = tokenStore.getAccessToken()
    if (token) headers['Authorization'] = `Bearer ${token}`
  }

  let response = await fetch(`${BASE_URL}${path}`, {
    ...rest,
    headers,
    credentials: 'include', // send refresh token cookie
    body: multipart ? body : body !== undefined ? JSON.stringify(body) : undefined,
  })

  // Attempt refresh on 401
  if (response.status === 401 && !skipAuth) {
    const refreshed = await tryRefresh()
    if (refreshed) {
      headers['Authorization'] = `Bearer ${tokenStore.getAccessToken()}`
      response = await fetch(`${BASE_URL}${path}`, {
        ...rest,
        headers,
        credentials: 'include',
        body: multipart ? body : body !== undefined ? JSON.stringify(body) : undefined,
      })
    }
    // A successful refresh may reveal a validation/server error, not an expired session.
    if (!refreshed || response.status === 401) {
      tokenStore.clear()
      window.dispatchEvent(new Event('auth:session-expired'))
      throw new ApiError(401, 'Unauthorized', 'Session expired')
    }
  }

  if (!response.ok) {
    let title = 'Error'
    let detail = response.statusText
    try {
      const problem = await response.json()
      title = problem.title ?? title
      detail = problem.detail ?? detail
    } catch {}
    const mediaType = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase()
    throw new ApiError(response.status, title, detail, mediaType)
  }

  if (response.status === 204) return undefined as T
  return response.json()
}

let refreshInFlight: Promise<boolean> | null = null

async function tryRefresh(): Promise<boolean> {
  if (refreshInFlight) return refreshInFlight
  refreshInFlight = refreshSession()
  try {
    return await refreshInFlight
  } finally {
    refreshInFlight = null
  }
}

async function refreshSession(): Promise<boolean> {
  try {
    const res = await fetch(`${BASE_URL}/api/v1/auth/refresh`, {
      method: 'POST',
      credentials: 'include',
    })
    if (!res.ok) return false
    const { accessToken } = await res.json()
    tokenStore.setAccessToken(accessToken)
    return true
  } catch {
    return false
  }
}

export const api = {
  get: <T>(path: string, opts?: RequestOptions) =>
    request<T>(path, { ...opts, method: 'GET' }),
  post: <T>(path: string, body?: unknown, opts?: RequestOptions) =>
    request<T>(path, { ...opts, method: 'POST', body }),
  put: <T>(path: string, body?: unknown, opts?: RequestOptions) =>
    request<T>(path, { ...opts, method: 'PUT', body }),
  patch: <T>(path: string, body?: unknown, opts?: RequestOptions) =>
    request<T>(path, { ...opts, method: 'PATCH', body }),
  delete: <T>(path: string, opts?: RequestOptions) =>
    request<T>(path, { ...opts, method: 'DELETE' }),
}
