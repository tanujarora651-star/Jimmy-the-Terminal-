import { BOX_OF, DOTS, FRAMES, type Dot, type DotId, type Frame, type Read, type Trade } from '../core/prime/box'
import results from '../core/prime/results.json'
import { when } from '../core/steps'
import { PRIME_MARKETS, type PrimeQuote } from '../venues/prime'
import { formatPrice } from '../venues/tfguard'
import type { Reads } from './usePrime'

export const NAME: Record<Frame, string> = { '1m': '1m', '3m': '3m', '5m': '5m', '15m': '15m', '30m': '30m', '1h': '1H', '4h': '4H', '1d': '1D' }
const BOX_NAME = { '1h': '1-hour', '4h': '4-hour', '1d': 'daily', '1w': 'weekly' } as const
export const wordOf = (side: number) => (side > 0 ? 'BUY' : 'SELL')
const ink = (side: number) => (side > 0 ? 'text-[#00F5A0]' : side < 0 ? 'text-[#FF3B6B]' : 'text-[#8A94A6]')
const shortR = (r: number) => `${r >= 0 ? '+' : '−'}${Math.abs(r).toFixed(1)}R`
const shell = 'rounded-2xl border border-white/10 bg-[#0B1220] p-3'

const CLOSE = { '1h': '1H', '4h': '4H', '1d': 'daily', '1w': 'weekly' } as const
/** The first thing the next plan is waiting for, in a few words. */
export function needOf(sym: string, read: Read): string {
  const n = read.next!
  if (n.flip) return `needs ${CLOSE[BOX_OF[read.tf]]} close ${n.side > 0 ? 'above' : 'below'} ${formatPrice(sym, n.flip)}`
  if (n.forming) return `new box ${clock(n.box.from)}`
  if (n.missing.length) return `needs ${n.missing.join(' + ')}`
  if (n.back) return `needs price back ${n.side > 0 ? 'above' : 'below'} the box`
  return read.stage === 'TAPPED' ? 'box tapped' : 'after a tap'
}

/** One line that says where the setup stands. */
export function statusOf(sym: string, read: Read | undefined, enter = false): string {
  if (!read) return 'READING CANDLES…'
  if (read.trade) return `${wordOf(read.trade.side)} ACTIVE · ${enter ? 'CAN ENTER' : 'ENTRY PASSED'}`
  if (read.stage === 'TAPPED' && read.next!.back) return `PLAN ${wordOf(read.next!.side)} · ${needOf(sym, read).toUpperCase()}`
  if (read.stage === 'TAPPED') return `${wordOf(read.plan!.side)} · BOX TAPPED, WAIT FOR THE CLOSE`
  if (read.stage === 'WAIT') return `${wordOf(read.plan!.side)} PLANNED · WAIT FOR THE TAP`
  if (read.next) return `PLAN ${wordOf(read.next.side)} · ${needOf(sym, read).toUpperCase()}`
  return 'WAITING FOR THE NEW BOX'
}
export const clock = (t: number) => (t - Date.now() > 20 * 3_600_000 ? new Date(t).toLocaleDateString('en-US', { weekday: 'short', day: 'numeric' }) : new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }))

export function Dots({ dots }: { dots: Record<DotId, Dot> | null }) {
  return (
    <div data-dots="1" className="flex shrink-0 items-center gap-2" title="Price above the box of that period is green, inside it grey, below it red">
      {DOTS.map((id) => {
        const d = dots?.[id] ?? null
        const word = d === 1 ? 'above its box' : d === -1 ? 'below its box' : d === 0 ? 'inside its box' : 'not enough history'
        return <span key={id} data-dot={id} data-side={d ?? ''} aria-label={`${id}: ${word}`} className="flex items-center gap-1 text-[10px] text-[#C5CCD8]"><span className={`h-2 w-2 rounded-full ${d === 1 ? 'bg-[#00F5A0]' : d === -1 ? 'bg-[#FF3B6B]' : d === 0 ? 'bg-[#8A94A6]' : 'border border-[#5B6473]'}`} />{id}</span>
      })}
    </div>
  )
}

/** The setup of the chart's timeframe: where it stands, its prices and the steps that are still missing. */
export function SetupCard({ sym, read, last, perp, enter }: { sym: string; read: Read | undefined; last: number | undefined; perp: boolean; enter: boolean }) {
  if (!read) return <section data-setup="LOADING" className={`${shell} text-sm text-[#8A94A6]`}>Reading candles…</section>
  const t = read.trade ?? read.next
  const price = (n: number) => formatPrice(sym, n)
  const now = read.trade && last ? (read.trade.side * (last - read.trade.entry)) / Math.abs(read.trade.entry - read.trade.stop) : null
  return (
    <section data-setup={read.stage} className={shell}>
      <div className="flex items-start justify-between gap-2">
        <h3 className={`text-base font-bold ${t ? ink(t.side) : ''}`}>{statusOf(sym, read, enter)}</h3>
        <span className="shrink-0 rounded-full bg-[#171E2B] px-2 py-0.5 text-[11px] text-[#8A94A6]">{NAME[read.tf]} · paper</span>
      </div>
      {t ? (
        <div className="num mt-2 grid grid-cols-3 gap-1.5 text-center text-sm">
          {([['Entry', t.entry, ''], ['Stop', t.stop, 'text-[#FF3B6B]'], ['Target', t.target, 'text-[#00F5A0]']] as const).map(([name, n, color]) => <div key={name} data-level={name} className="rounded-xl bg-[#101826] py-2"><span className="block text-[10px] text-[#8A94A6]">{read.trade ? name : `${name} ~`}</span><span className={color}>{price(n)}</span></div>)}
        </div>
      ) : null}
      {read.trade ? <p className="mt-2 text-xs text-[#C5CCD8]">Opened {when(read.trade.opened)}.{now == null ? '' : ` Now ${shortR(now)} before costs.`} Out at the stop or the target. 1R is the distance to the stop, the target is 2R.{enter ? '' : ' Price has moved on or the first candles are over, so wait for the next plan.'}</p> : null}
      {read.why ? <p data-why="1" className="mt-2 text-xs text-[#C5CCD8]">{read.why}.</p> : null}
      {read.checks.length && !read.trade ? (
        <ul className="mt-2 space-y-1 text-xs">
          {read.checks.map((c) => <li key={c.text} data-check={c.ok ? '1' : '0'} className="flex gap-2"><span className={c.ok ? 'text-[#00F5A0]' : 'text-[#8A94A6]'}>{c.ok ? '✓' : '○'}</span><span className={c.ok ? '' : 'text-[#8A94A6]'}>{c.text}</span></li>)}
        </ul>
      ) : null}
      {!read.trade && read.next ? <p className="mt-2 text-[11px] text-[#8A94A6]">The real entry is the open after the candle that closes out of the box, so these prices can still shift.</p> : null}
      {read.next && (read.trade || read.next.forming) ? <div data-next={read.next.side} className="num mt-2 rounded-xl bg-[#101826] px-2.5 py-2 text-[11px] text-[#8A94A6]">
        {read.trade ? <><span className={`font-semibold ${ink(read.next.side)}`}>Then {wordOf(read.next.side)}</span> about {price(read.next.entry)} · stop {price(read.next.stop)} · target {price(read.next.target)}{read.next.forming ? `, at the new box ${clock(read.next.box.from)}` : ''}. </> : null}
        {read.next.flip ? `The next box must point ${read.next.side > 0 ? 'up' : 'down'}: ${needOf(sym, read)}, at ${clock(read.next.box.from)}. ` : ''}{read.next.missing.length ? `Still needs: ${read.next.missing.map((m) => (m === 'EMA' ? `9 EMA ${read.next!.side > 0 ? 'above' : 'below'} 21` : `${m} ${read.next!.side > 0 ? 'green' : 'red'}`)).join(', ')}, a tap and a close.` : 'Dots and averages fit. Still needs a tap and a close.'}
      </div> : null}
      {read.box ? <p data-box-line="1" className="num mt-2 text-[11px] text-[#E6C84F]">Black box ({BOX_NAME[BOX_OF[read.tf]]}) {price(read.box.bottom)} to {price(read.box.top)}, until {when(read.box.to)}</p> : null}
      <p className="mt-2 text-[11px] text-[#FFB800]">{results[read.tf].avg < 0 ? `On the ${NAME[read.tf]} chart these setups lost money in the 2020–2026 test.` : `On the ${NAME[read.tf]} chart these setups gained a little in the 2020–2026 test, too little to rule out luck.`} Watch them on paper, not with real money.{perp ? '' : ' Prices are spot, not the perpetual.'}</p>
    </section>
  )
}

/** Over everything else on the page while a trade that has just been confirmed can still be joined near its entry. */
export function EnterBanner({ sym, trades, last, onPick }: { sym: string; trades: Trade[]; last: number; onPick: (tf: Frame) => void }) {
  const [t, ...more] = trades
  if (!t) return null
  const price = (n: number) => formatPrice(sym, n)
  return (
    <div data-enter={t.tf} role="status" className={`border-b border-black/30 px-3 py-2 text-[#05070D] lg:px-4 ${t.side > 0 ? 'bg-[#00F5A0]' : 'bg-[#FF6B8F]'}`}>
      <button type="button" className="block w-full text-left" onClick={() => onPick(t.tf)}>
        <span className="flex items-center justify-between gap-2"><span className="text-[15px] font-extrabold leading-tight">ACTIVE NOW · CAN ENTER</span><span className="shrink-0 rounded-full bg-black/15 px-2 py-0.5 text-[10px] font-bold">PAPER</span></span>
        <span className="block text-[13px] font-bold">{wordOf(t.side)} {sym} {NAME[t.tf]} at {price(t.entry)} <span className="num font-semibold">(now {price(last)})</span></span>
        <span className="num block text-[11px] font-semibold">Stop {price(t.stop)} · Target {price(t.target)}</span>
      </button>
      {more.length ? <div className="mt-1 flex flex-wrap gap-1">{more.map((m) => <button key={m.tf} type="button" data-enter-also={m.tf} onClick={() => onPick(m.tf)} className="rounded-full bg-black/15 px-2.5 py-1 text-[11px] font-bold">{NAME[m.tf]} {wordOf(m.side)} {price(m.entry)}</button>)}</div> : null}
    </div>
  )
}

/** All timeframes of this market at once. Tapping one opens its chart. */
export function FramesCard({ sym, reads, tf, enters, onPick }: { sym: string; reads: Reads | undefined; tf: Frame; enters: Frame[]; onPick: (tf: Frame) => void }) {
  return (
    <section data-frames="1" className={shell}>
      <h3 className="mb-2 text-sm font-semibold">{sym} setups on every timeframe</h3>
      <div className="space-y-1">
        {FRAMES.map((f) => {
          const r = reads?.[f]
          const t = r?.trade ?? r?.next
          return (
            <button key={f} data-frame={f} data-stage={r?.stage ?? ''} aria-pressed={tf === f} onClick={() => onPick(f)} className={`flex min-h-10 w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs ${tf === f ? 'bg-[#101826] ring-1 ring-[#00F5A0]/40' : 'bg-[#101826]'}`}>
              <span className="w-8 shrink-0 font-semibold">{NAME[f]}</span>
              {t ? (
                <span className="min-w-0 flex-1"><span className={`font-semibold ${ink(t.side)}`}>{wordOf(t.side)} {r!.stage === 'ACTIVE' ? (enters.includes(f) ? 'ACTIVE · CAN ENTER' : 'ACTIVE') : r!.stage === 'TAPPED' ? 'TAPPED' : 'PLANNED'}</span>{r!.trade || r!.plan ? null : <span className="text-[#8A94A6]"> · {needOf(sym, r!)}</span>}<span className="num block text-[11px] text-[#8A94A6]">{r!.trade ? 'from' : 'about'} {formatPrice(sym, t.entry)} · stop {formatPrice(sym, t.stop)} · target {formatPrice(sym, t.target)}</span></span>
              ) : <span className="min-w-0 flex-1 text-[11px] text-[#8A94A6]">{r ? r.why : 'Not enough candles yet'}</span>}
            </button>
          )
        })}
      </div>
    </section>
  )
}

const ENDED: Record<Trade['state'], string> = { OPEN: 'open', TARGET: 'target', STOP: 'stop', TIME: 'time ran out' }
/** The trades these rules gave on the candles that are loaded. Worked out again on every visit, nothing is stored. */
export function LastCard({ sym, read }: { sym: string; read: Read | undefined }) {
  const done = read?.trades.filter((t) => t.r != null) ?? []
  const won = done.filter((t) => t.r! > 0).length
  return (
    <section data-last={done.length} className={shell}>
      <h3 className="text-sm font-semibold">Last {read ? NAME[read.tf] : ''} setups</h3>
      {done.length ? <p className="num mt-1 text-xs text-[#C5CCD8]">{done.length} closed since {when(read!.trades[0]!.opened)}: {won} won, {done.length - won} lost, {shortR(done.reduce((s, t) => s + t.r!, 0))} together after costs.</p> : <p className="mt-1 text-xs text-[#8A94A6]">None on the candles that are loaded.</p>}
      <div className="mt-2 max-h-72 space-y-1 overflow-y-auto">
        {[...(read?.trades ?? [])].reverse().slice(0, 30).map((t) => (
          <div key={t.id} data-past={t.state} className="num flex items-center justify-between gap-2 rounded-xl bg-[#101826] px-2.5 py-1.5 text-[11px]">
            <span><span className={`font-semibold ${ink(t.side)}`}>{wordOf(t.side)}</span> {formatPrice(sym, t.entry)}</span>
            <span className="text-[#8A94A6]">{when(t.opened)} · {ENDED[t.state]}</span>
            <span className={t.r == null ? 'text-[#8A94A6]' : ink(t.r)}>{t.r == null ? '—' : shortR(t.r)}</span>
          </div>
        ))}
      </div>
    </section>
  )
}

export function TestCard() {
  return (
    <section data-tests="1" className={shell}>
      <h3 className="text-sm font-semibold">How these setups did, 2020 to 2026</h3>
      <p className="mt-1 text-xs text-[#C5CCD8]">BTC and ETH perpetuals, 0.07% fee and slippage on each side. R is the distance to the stop, and a win is 2R before costs.</p>
      <table className="num mt-2 w-full text-right text-xs">
        <thead className="text-[10px] text-[#8A94A6]"><tr><th className="text-left font-normal">Chart</th><th className="font-normal">Trades</th><th className="font-normal">Won</th><th className="font-normal">Average trade</th></tr></thead>
        <tbody>
          {FRAMES.map((f) => { const r = results[f]; return <tr key={f} data-test={f} className="border-t border-white/5"><td className="py-1.5 text-left">{NAME[f]}</td><td>{r.trades.toLocaleString('en-US')}</td><td>{Math.round(r.won * 100)}%</td><td className={ink(r.avg)}>{r.avg >= 0 ? '+' : '−'}{Math.abs(r.avg).toFixed(2)}R</td></tr> })}
        </tbody>
      </table>
      <p className="mt-2 text-xs text-[#FFB800]">No timeframe passed. On the short charts fees are larger than the edge. 4H was the only one above zero, and that can still be luck.</p>
      <p className="mt-2 text-[11px] text-[#8A94A6]">The black box is the Central Pivot Range, a public indicator. It matched all 11 boxes measured on public livestream pictures, and the coloured dots matched 15 of 15. How The Trading Junction picks entries, stops and targets is not public, so those rules, the order blocks and the Core levels are Jimmy’s own. Jimmy has no link with them. Each box size above 1 hour is Jimmy’s own choice too.</p>
    </section>
  )
}

export function WatchList({ sym, last, quotes, onPick }: { sym: string; last: number | undefined; quotes: PrimeQuote[]; onPick: (id: string) => void }) {
  return (
    <div className="space-y-1.5">
      {PRIME_MARKETS.map((m) => {
        const q = quotes.find((x) => x.id === m.id)
        const price = m.id === sym && last ? last : q?.price
        return (
          <button key={m.id} data-market={m.id} disabled={m.missing} title={m.note} aria-pressed={m.id === sym} className={`flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left disabled:opacity-60 ${m.id === sym ? 'bg-[#101826] ring-1 ring-[#00F5A0]/40' : 'bg-[#171E2B] lg:bg-[#0B1220]'}`} onClick={() => onPick(m.id)}>
            <span className="min-w-0"><span className="block text-sm font-semibold">{m.name.replace(' perp', '')}</span><span className="block text-[10px] text-[#8A94A6]">{m.note}</span></span>
            <span className="num shrink-0 text-right text-sm">{price ? formatPrice(m.id, price) : m.missing ? 'no feed' : '—'}<span className="block text-[10px]">{q?.change == null ? null : <span className={ink(q.change || 1)}>{q.change >= 0 ? '+' : ''}{q.change.toFixed(2)}%</span>} <span className="text-[#8A94A6]">{q?.kind ?? ''}</span></span></span>
          </button>
        )
      })}
    </div>
  )
}
