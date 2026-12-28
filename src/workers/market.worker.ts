import type { Sym } from '../core/events'
import { enrichHistory, loadVenue, type Timeframe, type VenueSnapshot } from '../venues/fetch'

let timer: number | null = null
let sym: Sym = 'BTC'
let tf: Timeframe = '15m'
let latest: VenueSnapshot | null = null
let gen = 0

async function refresh() {
  const mine = ++gen
  try {
    const snap = await loadVenue(sym, tf)
    if (mine !== gen) return
    latest = snap
    postMessage({ type: 'snapshot', snapshot: snap })
    const rich = await enrichHistory(snap)
    if (mine !== gen) return
    latest = rich
    postMessage({ type: 'snapshot', snapshot: rich })
  } catch (err) {
    postMessage({ type: 'error', message: err instanceof Error ? err.message : String(err) })
  }
}

self.onmessage = (ev: MessageEvent<{ type: string; sym?: Sym; tf?: Timeframe }>) => {
  if (ev.data.type === 'start' || ev.data.type === 'symbol') {
    if (ev.data.sym) sym = ev.data.sym
    if (ev.data.tf) tf = ev.data.tf
    void refresh()
    if (timer) clearInterval(timer)
    timer = setInterval(() => void refresh(), 8000) as unknown as number
  }
  if (ev.data.type === 'tick' && latest) {
    postMessage({ type: 'snapshot', snapshot: latest })
  }
}
