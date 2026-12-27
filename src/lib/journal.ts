import type { AgentWeights, JournalEntry } from '../types'
import { loadWeights, saveWeights } from './settings'

const DB_NAME = 'jimmy-terminal'
const STORE = 'journal'

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' })
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

export async function listJournal(): Promise<JournalEntry[]> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly')
    const req = tx.objectStore(STORE).getAll()
    req.onsuccess = () => {
      const rows = (req.result as JournalEntry[]).sort((a, b) => b.openedAt - a.openedAt)
      resolve(rows)
    }
    req.onerror = () => reject(req.error)
  })
}

export async function putJournal(entry: JournalEntry): Promise<void> {
  const db = await openDb()
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite')
    tx.objectStore(STORE).put(entry)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

export async function replaceJournal(entries: JournalEntry[]): Promise<void> {
  const db = await openDb()
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite')
    tx.objectStore(STORE).clear()
    for (const e of entries) tx.objectStore(STORE).put(e)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

export function journalStats(entries: JournalEntry[]) {
  const closed = entries.filter((e) => e.status === 'closed' && typeof e.pnl === 'number')
  const wins = closed.filter((e) => (e.pnl ?? 0) > 0)
  const losses = closed.filter((e) => (e.pnl ?? 0) <= 0)
  const net = closed.reduce((s, e) => s + (e.pnl ?? 0), 0)
  const winRate = closed.length ? wins.length / closed.length : 0
  const avgWin = wins.length ? wins.reduce((s, e) => s + (e.pnl ?? 0), 0) / wins.length : 0
  const avgLoss = losses.length ? Math.abs(losses.reduce((s, e) => s + (e.pnl ?? 0), 0) / losses.length) : 0
  const expectancy = closed.length ? net / closed.length : 0
  let peak = 0
  let equity = 0
  let maxDd = 0
  for (const e of [...closed].reverse()) {
    equity += e.pnl ?? 0
    peak = Math.max(peak, equity)
    maxDd = Math.max(maxDd, peak - equity)
  }
  const byRegime: Record<string, { n: number; pnl: number }> = {}
  for (const e of closed) {
    byRegime[e.regime] ??= { n: 0, pnl: 0 }
    byRegime[e.regime].n += 1
    byRegime[e.regime].pnl += e.pnl ?? 0
  }
  return { closed: closed.length, winRate, expectancy, net, avgWin, avgLoss, maxDd, byRegime }
}

export function adaptWeights(entries: JournalEntry[]): AgentWeights {
  const weights = loadWeights()
  const closed = entries.filter((e) => e.status === 'closed' && e.kind !== 'signal')
  if (closed.length < 5) return weights
  const winRate = closed.filter((e) => (e.pnl ?? 0) > 0).length / closed.length
  const next = { ...weights }
  if (winRate < 0.45) {
    next.critic = Math.min(1.8, next.critic + 0.05)
    next.news = Math.max(0.4, next.news - 0.03)
  } else if (winRate > 0.55) {
    next.smc = Math.min(1.4, next.smc + 0.03)
    next.quant = Math.min(1.4, next.quant + 0.03)
  }
  saveWeights(next)
  return next
}

export function exportJournal(entries: JournalEntry[]): string {
  return JSON.stringify({ exportedAt: new Date().toISOString(), entries }, null, 2)
}
