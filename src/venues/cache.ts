import type { VenueSnapshot } from './fetch'
import type { Sym } from '../core/events'

const PREFIX = 'jimmy.snap.'
const memory = new Map<string, VenueSnapshot>()

export function cacheKey(sym: Sym, tf: string): string {
  return `${PREFIX}${sym}.${tf}`
}

export function readCache(sym: Sym, tf: string): VenueSnapshot | null {
  const hot = memory.get(cacheKey(sym, tf))
  if (hot?.candles?.length) return hot
  try {
    const raw = localStorage.getItem(cacheKey(sym, tf))
    if (!raw) return null
    const snap = JSON.parse(raw) as VenueSnapshot
    if (!snap?.candles?.length) return null
    memory.set(cacheKey(sym, tf), snap)
    return snap
  } catch {
    return null
  }
}

export function writeCache(snap: VenueSnapshot, tf: string): void {
  const key = cacheKey(snap.sym, tf)
  const previous = memory.get(key)
  if (snap.market === 'SPOT' && previous?.market === 'PERP' && previous.candles.length) return
  memory.set(key, snap)
  try {
    localStorage.setItem(cacheKey(snap.sym, tf), JSON.stringify(snap))
  } catch {
    /* quota */
  }
}
