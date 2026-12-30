import { MIN_NEWEST, MIN_OLDER, type RuleTest } from '../core/guard'

const signed = (n: number) => `${n >= 0 ? '+' : ''}${n.toFixed(1)}R`

export function guardMessage(name: string, test: RuleTest | null): string {
  if (!test) return `${name} are still being tested on past prices.`
  const trades = test.older.trades + test.newest.trades
  const net = signed(test.older.netR + test.newest.netR)
  if (test.verdict === 'PROVEN') return `${name} made ${net} over ${trades} past trades, in both the older and the newest period.`
  if (test.verdict === 'LOSING') return `${name} lost money here: ${net} over ${trades} past trades after fees.`
  return `${name} have not proven themselves here: ${trades} past trades, ${signed(test.older.netR)} then ${signed(test.newest.netR)}.`
}

export function MoneyGuardCard({ sym, tf, setups, box, failed, pause, on, onToggle }: {
  sym: string
  tf: string
  setups: RuleTest | null
  box: RuleTest | null
  failed: boolean
  pause: string
  on: boolean
  onToggle: () => void
}) {
  const testing = !failed && (!setups || !box)
  const anyProven = setups?.verdict === 'PROVEN' || box?.verdict === 'PROVEN'
  const status = !on ? 'OFF' : pause ? 'PAUSED' : testing ? 'TESTING…' : anyProven ? 'UNLOCKED' : 'IDEAS LOCKED'
  const tone = status === 'UNLOCKED' ? 'text-[#00F5A0]' : status === 'IDEAS LOCKED' || status === 'PAUSED' ? 'text-[#FF3B6B]' : 'text-[#FFB800]'
  return (
    <section data-money-guard="1" className="glass rounded-2xl p-3">
      <div className="flex items-center gap-2">
        <h2 className="text-sm font-semibold">Money Guard</h2>
        <span className="text-[11px] text-[#8A94A6]">{sym} · {tf} chart ideas only</span>
        <span className={`ml-auto text-sm font-bold ${tone}`}>{status}</span>
      </div>
      {pause && on ? <p className="mt-1 text-xs text-[#FF3B6B]">{pause}</p> : null}
      {failed ? <p className="mt-1 text-xs text-[#8A94A6]">Past prices could not be loaded, so nothing is unlocked.</p> : null}
      <div className="mt-2 space-y-1">
        {([['Setups', setups], ['Black Box', box]] as const).map(([name, test]) => (
          <div key={name} className="num grid grid-cols-[5.5rem_1fr_auto] items-center gap-2 rounded-xl bg-[#101826] px-2 py-2 text-[11px]">
            <span className="font-sans font-semibold">{name}</span>
            <span className="text-[#8A94A6]">{test ? `${test.older.trades + test.newest.trades} trades · older ${signed(test.older.netR)} · newest ${signed(test.newest.netR)}` : failed ? 'not tested' : 'testing…'}</span>
            <span className={`font-sans font-semibold ${test?.verdict === 'PROVEN' ? 'text-[#00F5A0]' : test ? 'text-[#FF3B6B]' : 'text-[#8A94A6]'}`}>{test?.verdict === 'PROVEN' ? 'Open' : 'Locked'}</span>
          </div>
        ))}
      </div>
      <p className="mt-2 text-[11px] text-[#8A94A6]">
        Opens a rule only after {MIN_OLDER}+ older and {MIN_NEWEST}+ newest trades that both made money after fees. Pauses after a 1% loss in a day or 3 losses in a row. Even an unlocked rule can lose.
      </p>
      <button className="mt-2 h-9 w-full rounded-xl bg-[#171E2B] text-xs text-[#F3F6FA]" onClick={onToggle}>
        {on ? 'Practice anyway (paper money)' : 'Turn Money Guard back on'}
      </button>
    </section>
  )
}
