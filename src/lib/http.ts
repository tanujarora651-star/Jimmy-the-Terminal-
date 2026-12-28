export const FEED_TIMEOUT_MS = 3000

export async function fetchJson<T>(url: string, timeoutMs = FEED_TIMEOUT_MS): Promise<T> {
  const ctrl = new AbortController()
  const timer = window.setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetch(url, { signal: ctrl.signal, cache: 'no-store' })
    if (!res.ok) {
      const text = await res.text().catch(() => '')
      throw new Error(`${res.status} ${res.statusText} ${text.slice(0, 160)}`.trim())
    }
    const text = await res.text()
    if (!text.trim()) throw new Error(`${res.status} empty body`)
    return JSON.parse(text) as T
  } finally {
    window.clearTimeout(timer)
  }
}

export async function fetchText(url: string, timeoutMs = 12000): Promise<string> {
  const ctrl = new AbortController()
  const timer = window.setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetch(url, { signal: ctrl.signal, cache: 'no-store' })
    if (!res.ok) throw new Error(`${res.status} ${res.statusText}`)
    return await res.text()
  } finally {
    window.clearTimeout(timer)
  }
}

export async function firstOk<T>(
  attempts: { host: string; url: string }[],
  timeoutMs = FEED_TIMEOUT_MS,
): Promise<{ host: string; data: T }> {
  const errors: string[] = []
  for (const attempt of attempts) {
    try {
      const data = await fetchJson<T>(attempt.url, timeoutMs)
      return { host: attempt.host, data }
    } catch (err) {
      errors.push(`${attempt.host}: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  throw new Error(errors.join(' | ') || 'All endpoints failed')
}
