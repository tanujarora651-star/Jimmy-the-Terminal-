import { useEffect, useRef, useState } from 'react'
import { cleanForced, type Forced } from '../core/prime/liquidations'
import { forcedStream } from '../venues/prime'

const KEY = 'jimmy.prime.forced'
const read = () => {
  try {
    return cleanForced(JSON.parse(localStorage.getItem(KEY) ?? 'null'), Date.now())
  } catch {
    return {}
  }
}

/** Forced orders seen by this device in the last day, newest first. Binance has no public list of earlier ones. */
export function useForced() {
  const [rows, setRows] = useState<Record<string, Forced[]>>(read)
  const [live, setLive] = useState(false)
  const now = useRef(rows)
  useEffect(() => {
    let heard = 0
    let changed = false
    const stop = forcedStream((symbol, row) => {
      now.current = { ...now.current, [symbol]: [row, ...(now.current[symbol] ?? [])].slice(0, 3000) }
      changed = true
    }, () => { heard = Date.now() })
    // Once a second is enough for the eye, and saves the phone work during a cascade.
    const id = window.setInterval(() => {
      setLive(Date.now() - heard < 20_000)
      if (!changed) return
      changed = false
      now.current = cleanForced(now.current, Date.now())
      setRows(now.current)
      try {
        localStorage.setItem(KEY, JSON.stringify(now.current))
      } catch {
        /* storage is optional */
      }
    }, 1000)
    return () => {
      window.clearInterval(id)
      stop()
    }
  }, [])
  return { rows, live }
}
