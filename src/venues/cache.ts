import type { VenueSnapshot } from './fetch'
import type { Sym } from '../core/events'

const PREFIX = 'jimmy.snap.'

export function cacheKey(sym: Sym, tf: string): string {
  return `${PREFIX}${sym}.${tf}`
}

export function readCache(sym: Sym, tf: string): VenueSnapshot | null {
  try {
    const raw = localStorage.getItem(cacheKey(sym, tf))
    if (!raw) return null
    const snap = JSON.parse(raw) as VenueSnapshot
    if (!snap?.candles?.length) return null
    return snap
  } catch {
    return null
  }
}

export function writeCache(snap: VenueSnapshot, tf: string): void {
  try {
    localStorage.setItem(cacheKey(snap.sym, tf), JSON.stringify(snap))
  } catch {
    /* quota */
  }
}
