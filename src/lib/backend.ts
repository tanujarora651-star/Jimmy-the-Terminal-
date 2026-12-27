export async function pingBackend(baseUrl: string): Promise<{ ok: boolean; detail: string }> {
  if (!baseUrl.trim()) return { ok: false, detail: 'No backend URL configured' }
  try {
    const res = await fetch(`${baseUrl.replace(/\/$/, '')}/health`)
    const data = (await res.json()) as { ok?: boolean; mode?: string }
    return { ok: Boolean(data.ok), detail: data.mode ? `Backend ${data.mode}` : 'Backend reachable' }
  } catch (err) {
    return { ok: false, detail: err instanceof Error ? err.message : 'Backend unreachable' }
  }
}

export async function backendGet<T>(baseUrl: string, path: string): Promise<T> {
  const res = await fetch(`${baseUrl.replace(/\/$/, '')}${path}`)
  if (!res.ok) throw new Error(`Backend ${res.status}`)
  return (await res.json()) as T
}

export async function backendPost<T>(baseUrl: string, path: string, body: unknown): Promise<T> {
  const res = await fetch(`${baseUrl.replace(/\/$/, '')}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw new Error(`Backend ${res.status}`)
  return (await res.json()) as T
}
