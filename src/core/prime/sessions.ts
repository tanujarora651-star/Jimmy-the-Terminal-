import type { Candle } from '../events'
import { HOUR, MINUTE } from './bars.ts'

/** Business hours in each city's own clock, so summer time moves them in UTC by itself. Weekdays only; holidays are not known here. */
export const SESSIONS = [
  { id: 'Asia', zone: 'Asia/Tokyo', from: 9 * 60, to: 18 * 60 },
  { id: 'London', zone: 'Europe/London', from: 8 * 60, to: 16 * 60 + 30 },
  { id: 'New York', zone: 'America/New_York', from: 8 * 60, to: 17 * 60 },
] as const
export type SessionId = (typeof SESSIONS)[number]['id']

const formats = new Map<string, Intl.DateTimeFormat>()
const offsets = new Map<string, number>()

/** Minutes a place is ahead of UTC at that moment. */
export function zoneOffset(time: number, zone: string): number {
  const hour = Math.floor(time / HOUR) * HOUR
  const key = `${zone}${hour}`
  const known = offsets.get(key)
  if (known != null) return known
  let f = formats.get(zone)
  if (!f) formats.set(zone, (f = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' })))
  const p = Object.fromEntries(f.formatToParts(hour).map((x) => [x.type, Number(x.value)]))
  const minutes = (Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!) - hour) / MINUTE
  if (offsets.size > 400_000) offsets.clear()
  offsets.set(key, minutes)
  return minutes
}

export function inSession(time: number, id: SessionId): boolean {
  const s = SESSIONS.find((x) => x.id === id)!
  const local = new Date(time + zoneOffset(time, s.zone) * MINUTE)
  const day = local.getUTCDay()
  const at = local.getUTCHours() * 60 + local.getUTCMinutes()
  return day > 0 && day < 6 && at >= s.from && at < s.to
}

/** The session with the latest open at that moment: New York over London over Asia. */
export function sessionAt(time: number): SessionId | 'Off hours' {
  return inSession(time, 'New York') ? 'New York' : inSession(time, 'London') ? 'London' : inSession(time, 'Asia') ? 'Asia' : 'Off hours'
}

export interface SessionRange { id: SessionId; high: number; low: number; from: number; known: number }

/** Hands out a session's high and low once it has ended with no candle missing. */
export class SessionTracker {
  private readonly open = new Map<SessionId, { high: number; low: number; from: number; bars: number }>()
  private readonly base: number
  constructor(base: number) {
    this.base = base
  }

  push(c: Candle): SessionRange[] {
    const done: SessionRange[] = []
    const end = c.time + this.base
    for (const s of SESSIONS) {
      const now = this.open.get(s.id)
      if (inSession(c.time, s.id)) {
        const local = c.time + zoneOffset(c.time, s.zone) * MINUTE
        const from = c.time - ((local / MINUTE) % 1440 - s.from) * MINUTE
        if (now?.from === from) {
          now.high = Math.max(now.high, c.high)
          now.low = Math.min(now.low, c.low)
          now.bars++
        } else this.open.set(s.id, { high: c.high, low: c.low, from, bars: 1 })
      }
      const row = this.open.get(s.id)
      if (!row) continue
      const closes = row.from + (s.to - s.from) * MINUTE
      if (end < closes) continue
      this.open.delete(s.id)
      if (end === closes && row.bars === (closes - row.from) / this.base) done.push({ id: s.id, high: row.high, low: row.low, from: row.from, known: end })
    }
    return done
  }
}
