import type { Sym } from '../core/events'
import { loadVenue, type VenueSnapshot } from '../venues/fetch'

let timer: number | null = null
let sym: Sym = 'BTC'
let latest: VenueSnapshot | null = null

async function refresh() {
  try {
    latest = await loadVenue(sym)
    postMessage({ type: 'snapshot', snapshot: latest })
  } catch (err) {
    postMessage({ type: 'error', message: err instanceof Error ? err.message : String(err) })
  }
}

self.onmessage = (ev: MessageEvent<{ type: string; sym?: Sym }>) => {
  if (ev.data.type === 'start' || ev.data.type === 'symbol') {
    if (ev.data.sym) sym = ev.data.sym
    void refresh()
    if (timer) clearInterval(timer)
    timer = setInterval(() => void refresh(), 4000) as unknown as number
  }
  if (ev.data.type === 'tick' && latest) {
    postMessage({ type: 'snapshot', snapshot: latest })
  }
}
