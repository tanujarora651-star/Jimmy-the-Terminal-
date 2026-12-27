function authHeaders(token: string): HeadersInit {
  return token ? { Authorization: `Bearer ${token}` } : {}
}

export async function pingBackend(baseUrl: string, token = ''): Promise<{ ok: boolean; detail: string }> {
  if (!baseUrl.trim()) return { ok: false, detail: 'No backend URL configured' }
  try {
    const health = await fetch(`${baseUrl.replace(/\/$/, '')}/health`)
    const data = (await health.json()) as { ok?: boolean; mode?: string }
    if (!data.ok) return { ok: false, detail: 'Backend unhealthy' }
    if (!token.trim()) return { ok: false, detail: 'Backend reachable. Enter the backend token to authorize account routes.' }
    const account = await fetch(`${baseUrl.replace(/\/$/, '')}/account`, { headers: authHeaders(token) })
    if (account.status === 401) return { ok: false, detail: 'Backend token rejected' }
    if (!account.ok) return { ok: false, detail: `Backend ${account.status}` }
    return { ok: true, detail: data.mode ? `Backend ${data.mode} authorized` : 'Backend authorized' }
  } catch (err) {
    return { ok: false, detail: err instanceof Error ? err.message : 'Backend unreachable' }
  }
}

export async function backendGet<T>(baseUrl: string, path: string, token: string): Promise<T> {
  const res = await fetch(`${baseUrl.replace(/\/$/, '')}${path}`, { headers: authHeaders(token) })
  if (!res.ok) throw new Error(`Backend ${res.status}`)
  return (await res.json()) as T
}

export async function backendPost<T>(baseUrl: string, path: string, body: unknown, token: string): Promise<T> {
  const res = await fetch(`${baseUrl.replace(/\/$/, '')}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders(token) },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw new Error(`Backend ${res.status}`)
  return (await res.json()) as T
}
