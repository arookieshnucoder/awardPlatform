/**
 * In-memory JWT access token store.
 * Access token lives only in memory — never localStorage or sessionStorage.
 * Refresh token lives in an httpOnly cookie managed by the server.
 */

let _accessToken: string | null = null
let _userId: string | null = null

// Only the account ID is shared between tabs. The tokens stay in memory and the httpOnly cookie.
export const browserAccountKey = 'hackhub-active-account'

export function getBrowserAccount(): string | null {
  try { return localStorage.getItem(browserAccountKey) } catch { return null }
}

export function setBrowserAccount(userId: string) {
  try { localStorage.setItem(browserAccountKey, userId) } catch { /* Storage may be disabled. */ }
}

export const tokenStore = {
  getAccessToken: (): string | null => _accessToken,
  getUserId: (): string | null => _userId,
  setAccessToken: (token: string, userId?: string): void => {
    _accessToken = token
    _userId = userId ?? null
  },
  clear: (): void => { _accessToken = null; _userId = null },
  hasToken: (): boolean => _accessToken !== null,
}
