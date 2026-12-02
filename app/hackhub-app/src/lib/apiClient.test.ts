import { describe, it, expect, beforeEach, vi } from 'vitest'
import { api, ApiError } from './apiClient'
import { browserAccountKey, setBrowserAccount, tokenStore } from './tokenStore'

// Mock global fetch
const fetchMock = vi.fn()
vi.stubGlobal('fetch', fetchMock)

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function emptyResponse(status = 204): Response {
  return new Response(null, { status })
}

describe('api client', () => {
  beforeEach(() => {
    fetchMock.mockReset()
    tokenStore.clear()
    localStorage.removeItem(browserAccountKey)
  })

  it('GET request returns parsed JSON', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ id: '1', name: 'test' }))

    const result = await api.get<{ id: string; name: string }>('/api/v1/test')
    expect(result.name).toBe('test')
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/test', expect.any(Object))
  })

  it('attaches Bearer token from tokenStore', async () => {
    tokenStore.setAccessToken('my-jwt')
    fetchMock.mockResolvedValueOnce(jsonResponse({}))

    await api.get('/api/v1/protected')

    const [, options] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect((options.headers as Record<string, string>)['Authorization']).toBe('Bearer my-jwt')
  })

  it('omits Authorization header when no token', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({}))

    await api.get('/api/v1/public')

    const [, options] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect((options.headers as Record<string, string>)['Authorization']).toBeUndefined()
  })

  it('POST sends JSON body', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ created: true }, 201))

    await api.post('/api/v1/things', { name: 'foo' })

    const [, options] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(options.method).toBe('POST')
    expect(options.body).toBe(JSON.stringify({ name: 'foo' }))
  })

  it('204 response returns undefined', async () => {
    fetchMock.mockResolvedValueOnce(emptyResponse(204))

    const result = await api.delete('/api/v1/things/1')
    expect(result).toBeUndefined()
  })

  it('non-2xx throws ApiError', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ title: 'Not Found', detail: 'resource missing' }, 404)
    )

    await expect(api.get('/api/v1/missing')).rejects.toMatchObject({
      status: 404,
      title: 'Not Found',
    })
  })

  it('non-2xx without JSON body still throws ApiError', async () => {
    fetchMock.mockResolvedValueOnce(new Response('Bad Gateway', { status: 502 }))

    await expect(api.get('/api/v1/broken')).rejects.toBeInstanceOf(ApiError)
  })

  it('preserves the status and media type of an HTML response from an upstream gateway', async () => {
    fetchMock.mockResolvedValueOnce(new Response('<html><title>Request blocked</title></html>', {
      status: 405,
      statusText: 'Method Not Allowed',
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    }))

    await expect(api.post('/api/v1/hackathons/campaign/ideas', { title: 'Local test' })).rejects.toMatchObject({
      status: 405,
      mediaType: 'text/html',
      message: 'Method Not Allowed',
    })
    expect(fetchMock).toHaveBeenCalledOnce()
  })

  it('401 with successful refresh retries the request', async () => {
    tokenStore.setAccessToken('expired-token', 'employee')

    // First call returns 401
    fetchMock.mockResolvedValueOnce(emptyResponse(401))
    // Refresh call returns new token
    fetchMock.mockResolvedValueOnce(jsonResponse({ accessToken: 'new-token', user: { id: 'employee' } }))
    // Retry returns success
    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true }))

    const result = await api.get<{ ok: boolean }>('/api/v1/protected')
    expect(result.ok).toBe(true)
    expect(tokenStore.getAccessToken()).toBe('new-token')
  })

  it('does not retry a request with another account’s refreshed token', async () => {
    tokenStore.setAccessToken('expired-employee-token', 'employee')
    fetchMock.mockResolvedValueOnce(emptyResponse(401))
    fetchMock.mockResolvedValueOnce(jsonResponse({ accessToken: 'admin-token', user: { id: 'admin' } }))

    await expect(api.get('/api/v1/award-events/event/workflow/people')).rejects.toMatchObject({ status: 401 })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(tokenStore.hasToken()).toBe(false)
  })

  it('stops a stale tab before it sends its previous account’s token', async () => {
    tokenStore.setAccessToken('admin-token', 'admin')
    setBrowserAccount('employee')

    await expect(api.get('/api/v1/award-events/event/workflow/people')).rejects.toMatchObject({ status: 401 })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(tokenStore.hasToken()).toBe(false)
  })

  it('discards an old account’s response without clearing the newly signed-in account', async () => {
    let respond!: (response: Response) => void
    fetchMock.mockReturnValueOnce(new Promise<Response>(resolve => { respond = resolve }))
    tokenStore.setAccessToken('admin-token', 'admin')
    const request = api.get('/api/v1/award-events/event/workflow/people')

    tokenStore.setAccessToken('employee-token', 'employee')
    setBrowserAccount('employee')
    respond(jsonResponse({ content: [] }))
    await expect(request).rejects.toMatchObject({ status: 401, message: 'Session changed' })
    expect(tokenStore.getAccessToken()).toBe('employee-token')
  })

  it('401 with failed refresh clears token and dispatches session-expired', async () => {
    tokenStore.setAccessToken('dead-token')
    const events: string[] = []
    window.addEventListener('auth:session-expired', () => events.push('fired'))

    fetchMock.mockResolvedValueOnce(emptyResponse(401))   // original
    fetchMock.mockResolvedValueOnce(emptyResponse(401))   // refresh fails

    await expect(api.get('/api/v1/secure')).rejects.toMatchObject({ status: 401 })
    expect(tokenStore.hasToken()).toBe(false)
    expect(events).toContain('fired')
  })

  it.each([403, 422, 500])('keeps the refreshed session when submission returns %s and exposes the actual error', async (status) => {
    tokenStore.setAccessToken('expired-token')
    const expired = vi.fn()
    window.addEventListener('auth:session-expired', expired)
    fetchMock.mockResolvedValueOnce(emptyResponse(401))
    fetchMock.mockResolvedValueOnce(jsonResponse({ accessToken: 'new-token' }))
    fetchMock.mockResolvedValueOnce(jsonResponse({ title: 'Vote rejected', detail: 'At most 2 votes per department.' }, status))
    await expect(api.post('/api/v1/me/votes', { ideaIds: ['nominee-1'] })).rejects.toMatchObject({
      status, message: 'At most 2 votes per department.',
    })
    expect(tokenStore.getAccessToken()).toBe('new-token')
    expect(expired).not.toHaveBeenCalled()
    expect(fetchMock.mock.calls[2][1].body).toBe(JSON.stringify({ ideaIds: ['nominee-1'] }))
    window.removeEventListener('auth:session-expired', expired)
  })

  it('expires the session if the retry is still unauthorized', async () => {
    tokenStore.setAccessToken('expired-token')
    fetchMock.mockResolvedValueOnce(emptyResponse(401))
    fetchMock.mockResolvedValueOnce(jsonResponse({ accessToken: 'new-token' }))
    fetchMock.mockResolvedValueOnce(emptyResponse(401))
    await expect(api.post('/api/v1/me/votes', { ideaIds: ['nominee-1'] })).rejects.toMatchObject({ status: 401 })
    expect(tokenStore.hasToken()).toBe(false)
  })

  it('shares one refresh when several protected requests expire together', async () => {
    tokenStore.setAccessToken('expired-test-token')
    let finishRefresh!: () => void
    const refreshGate = new Promise<void>((resolve) => { finishRefresh = resolve })
    fetchMock.mockImplementation(async (path: string, options: RequestInit) => {
      if (path.endsWith('/auth/refresh')) {
        await refreshGate
        return jsonResponse({ accessToken: 'refreshed-test-token' })
      }
      const headers = options.headers as Record<string, string>
      return headers.Authorization === 'Bearer refreshed-test-token'
        ? jsonResponse({ ok: true }) : emptyResponse(401)
    })
    const requests = Promise.all([api.get('/api/v1/first'), api.get('/api/v1/second')])
    await vi.waitFor(() => expect(fetchMock.mock.calls.some(([path]) => path.endsWith('/auth/refresh'))).toBe(true))
    finishRefresh()
    expect(await requests).toEqual([{ ok: true }, { ok: true }])
    expect(fetchMock.mock.calls.filter(([path]) => path.endsWith('/auth/refresh'))).toHaveLength(1)
  })

})
