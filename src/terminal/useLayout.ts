import { useEffect, useRef, useState } from 'react'
import { LAYOUT_KEY, cleanStore, loadStore, saveStore, type Context, type Store } from '../core/layout'
import { PRIME_MARKETS } from '../venues/prime'

const shelf = (): Storage | null => {
  try {
    return window.localStorage
  } catch {
    return null
  }
}
const context = (): Context => ({ markets: PRIME_MARKETS.filter((m) => !m.missing).map((m) => m.id), phone: window.innerWidth < 1024 })

/** The saved layouts of this workspace. Every change is written at once, so closing the app straight after loses nothing. */
export function useLayout() {
  const [first] = useState(() => loadStore(shelf(), context()))
  const [store, setStore] = useState(first.store)
  const [failed, setFailed] = useState(false)
  const now = useRef(first.store)
  const change = (fn: (s: Store) => Store) => {
    const next = fn(now.current)
    if (next === now.current) return
    now.current = next
    setStore(next)
    if (!first.locked) setFailed(!saveStore(shelf(), next))
  }
  useEffect(() => {
    if (!first.locked) setFailed(!saveStore(shelf(), now.current))
    // Another window of the app may save a layout. The list is shared, the chart on this screen is not.
    const other = (ev: StorageEvent) => {
      if (ev.key !== LAYOUT_KEY || !ev.newValue) return
      try {
        now.current = { ...now.current, presets: cleanStore(JSON.parse(ev.newValue) as Record<string, unknown>, context()).presets }
        setStore(now.current)
      } catch {
        /* keep what is here */
      }
    }
    window.addEventListener('storage', other)
    return () => window.removeEventListener('storage', other)
  }, [])
  const problem = first.locked ? 'A newer version of Jimmy saved your layouts. They are safe, but changes here are not kept.' : failed ? 'This browser does not allow saving. Changes last until you close the app.' : ''
  return { store, change, problem, latest: () => now.current }
}
