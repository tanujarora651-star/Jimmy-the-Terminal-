import { sumUp, type LegendState } from '../core/legends'
import { when } from '../core/steps'

const usd = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 0 })
const DAY = 86_400_000
/** An order this near to the price is called close: a usual day moves Bitcoin 3 to 4%. */
const NEAR = 2

export interface SetupStatus { state: 'loading' | 'waiting' | 'close' | 'confirmed' | 'active' | 'ended'; side: 1 | -1 | 0; title: string; text: string }

/** Where the followed setup stands, in one title and one line. Reaching the order price confirms it and opens the trade at the same moment. */
export function setupStatus(s: LegendState | undefined, price: number | undefined, today: number): SetupStatus {
  if (!s) return { state: 'loading', side: 0, title: 'BTC SETUP', text: 'Reading daily candles…' }
  const t = s.open[0]
  const word = (side: number) => (side > 0 ? 'LONG' : 'SHORT')
  const signed = (r: number) => `${r >= 0 ? '+' : '−'}${Math.abs(r).toFixed(2)}R`
  if (t) {
    const fresh = t.opened === today
    return {
      state: fresh ? 'confirmed' : 'active', side: t.side, title: `${fresh ? 'CONFIRMED · ' : ''}${word(t.side)} ACTIVE`,
      text: `From ${usd(t.entry)} · exit ${usd(t.exit)}${t.target ? ` · bank half ${usd(t.target)}` : ' · half banked'} · ${signed(t.r)}`,
    }
  }
  const last = s.closed.at(-1)
  if (last?.closed === today) return { state: 'ended', side: 0, title: 'NO TRADE ACTIVE', text: `${word(last.side)} closed today, ${signed(last.r)}. Next order tomorrow.` }
  const order = s.orders[0]
  if (!order) return { state: 'waiting', side: 0, title: 'WAITING', text: 'No trade is active.' }
  const away = price ? (Math.abs(price - order.price) / price) * 100 : null
  const close = away != null && away <= NEAR
  return {
    state: close ? 'close' : 'waiting', side: order.side, title: close ? 'GETTING CLOSE' : 'WAITING · NO TRADE ACTIVE',
    text: `Confirms if BTC ${order.side > 0 ? 'rises above' : 'falls below'} ${usd(order.price)}${away == null ? '' : ` · ${away.toFixed(1)}% away`}`,
  }
}

const SHORT_NAME: Record<LegendState['id'], string> = { steady: 'Best setup', turtle20: 'Turtle 20', turtle55: 'Turtle 55', ensemble: 'Ensemble' }

/** The same for all four strategies: every open trade counts, and without one the nearest order does. */
export function fourStatus(states: LegendState[] | null | undefined, price: number | undefined, today: number): SetupStatus {
  if (!states) return { state: 'loading', side: 0, title: 'BTC STRATEGIES', text: 'Reading daily candles…' }
  const open = states.flatMap((s) => { const t = sumUp(s); return t ? [{ s, t }] : [] })
  if (open.length) {
    const sides = new Set(open.map((x) => x.t.side))
    const fresh = open.some((x) => x.s.open.some((t) => t.opened === today))
    const word = sides.size > 1 ? 'LONG AND SHORT' : open[0]!.t.side > 0 ? 'LONG' : 'SHORT'
    // The ensemble leaves only after a daily close, so a dip through its price during the day is not an exit.
    const tell = ({ s, t }: (typeof open)[number]) => `${SHORT_NAME[s.id]} ${t.side > 0 ? 'LONG' : 'SHORT'} from ${usd(t.entry)}, ${t.n > 1 ? 'first ' : ''}exit ${s.id === 'ensemble' ? `if a day closes below ${usd(t.exits[1])}` : usd(t.exits[0])}, ${t.r >= 0 ? '+' : '−'}${Math.abs(t.r).toFixed(2)}R`
    return { state: fresh ? 'confirmed' : 'active', side: sides.size > 1 ? 0 : open[0]!.t.side, title: `${fresh ? 'NEW ' : ''}${word} ACTIVE · ${open.length} of ${states.length}`, text: `${open.slice(0, 2).map(tell).join(' · ')}${open.length > 2 ? ` · ${open.length - 2} more in Details` : ''}` }
  }
  const order = states.flatMap((s) => s.orders).sort((a, b) => Math.abs(a.price - (price ?? 0)) - Math.abs(b.price - (price ?? 0)))[0]
  const away = price && order ? (Math.abs(price - order.price) / price) * 100 : null
  const close = away != null && away <= NEAR
  return { state: close ? 'close' : 'waiting', side: order?.side ?? 0, title: close ? 'GETTING CLOSE' : 'WAITING · NO TRADE ACTIVE', text: `${order ? `Nearest: ${order.side > 0 ? 'BUY above' : 'SELL below'} ${usd(order.price)}${away == null ? '' : `, ${away.toFixed(1)}% away`} · ` : ''}Ensemble can buy after any daily close` }
}

/** Always at the top of PRIME, on every tab and market. */
export function SetupBar({ state, four, scalp, price, problem, now, onOpen }: { state: LegendState | undefined; /** Given when all four are followed. */ four?: LegendState[] | null; /** Given when scalps are followed as well. */ scalp?: string; price: number | undefined; problem: string; now: number; onOpen: () => void }) {
  const today = Math.floor(now / DAY) * DAY
  const s = four === undefined ? setupStatus(state, price, today) : fourStatus(four, price, today)
  const live = s.state === 'active' || s.state === 'confirmed'
  const color = live ? (s.side > 0 ? '#00F5A0' : s.side < 0 ? '#FF3B6B' : '#00D9FF') : s.state === 'close' ? '#FFB800' : '#8A94A6'
  const since = four === undefined ? state?.open[0]?.opened : undefined
  return (
    <div data-setup-bar={s.state} data-side={s.side} className="w-full rounded-xl border bg-[#0B1220] px-3 py-1.5 text-left" style={{ borderColor: live || s.state === 'close' ? color : 'rgba(255,255,255,0.1)', background: live ? `${color}1F` : undefined }}>
      <div className="flex items-center gap-3">
      <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${live || s.state === 'close' ? 'pulse-dot' : ''}`} style={{ background: color }} />
      <span className="min-w-0 flex-1" role="status">
        <span className="block text-[13px] font-semibold" style={{ color: s.state === 'loading' || s.state === 'waiting' || s.state === 'ended' ? '#F3F6FA' : color }}>{s.title}{since && s.state === 'active' ? <span className="text-[11px] font-normal text-[#8A94A6]"> since {when(since).split(',')[0]}</span> : null}</span>
        <span className="num block text-[11px] text-[#C5CCD8]">{problem && s.state === 'loading' ? problem : s.text}{problem && s.state !== 'loading' ? <span className="block text-[#FFB800]">Prices are not updating. This may be old.</span> : null}</span>
      </span>
      <span className="shrink-0 text-center text-[10px] leading-tight text-[#8A94A6]">{four === undefined ? 'BTC setup, paper' : scalp ? 'With scalps, paper' : 'All four, paper'}
        <button data-setup-details="1" onClick={onOpen} className="mt-0.5 block h-7 w-full rounded-lg bg-[#171E2B] px-3 text-[11px] text-[#F3F6FA]">Details</button>
      </span>
      </div>
      {scalp ? <div data-scalp-line="1" className="num mt-1 truncate border-t border-white/10 pt-1 text-[11px] text-[#C5CCD8]">{scalp}</div> : null}
    </div>
  )
}
