import { Btn, Panel, Stat } from '../components/ui'
import { exportJournal, journalStats, replaceJournal } from '../lib/journal'
import { fmtUsd } from '../lib/format'
import { useApp } from '../state/AppState'
import type { JournalEntry } from '../types'

function JournalCurve({ entries }: { entries: JournalEntry[] }) {
  const closed = [...entries].filter((e) => e.status === 'closed' && typeof e.pnl === 'number').reverse()
  if (!closed.length) return <div className="text-sm text-muted">The equity curve appears after the first closed paper trade.</div>
  let equity = 0
  const values = [0, ...closed.map((e) => (equity += e.pnl ?? 0))]
  const min = Math.min(...values)
  const max = Math.max(...values)
  const span = max - min || 1
  const pts = values.map((v, i) => `${(i / Math.max(1, values.length - 1)) * 320},${80 - ((v - min) / span) * 70}`).join(' ')
  return (
    <svg viewBox="0 0 320 88" className="h-24 w-full">
      <polyline points={pts} fill="none" stroke="#FFB800" strokeWidth="2" />
    </svg>
  )
}

export function JournalView() {
  const { journal, refreshJournal, paperCash, weights } = useApp()
  const stats = journalStats(journal)

  const download = () => {
    const blob = new Blob([exportJournal(journal)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'jimmy-journal.json'
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <Stat label="Closed trades" value={String(stats.closed)} />
        <Stat label="Win rate" value={`${(stats.winRate * 100).toFixed(2)}%`} hint="From recorded outcomes only" />
        <Stat label="Expectancy" value={fmtUsd(stats.expectancy)} />
        <Stat label="Net P&L" value={fmtUsd(stats.net)} />
        <Stat label="Max DD" value={fmtUsd(stats.maxDd)} />
        <Stat label="Paper cash" value={fmtUsd(paperCash)} />
        <Stat label="SMC weight" value={weights.smc.toFixed(2)} />
        <Stat label="Critic weight" value={weights.critic.toFixed(2)} />
      </div>
      <Panel title="Equity curve">
        <JournalCurve entries={journal} />
      </Panel>
      <Panel title="Regime performance">
        <div className="space-y-1 text-sm">
          {Object.entries(stats.byRegime).map(([k, v]) => (
            <div key={k} className="flex justify-between rounded-lg border border-line bg-panel-2 px-2 py-1">
              <span>{k}</span>
              <span className="font-mono">
                n={v.n} · {fmtUsd(v.pnl)}
              </span>
            </div>
          ))}
          {!Object.keys(stats.byRegime).length && <div className="text-muted">No closed trades yet.</div>}
        </div>
      </Panel>
      <Panel
        title="Ledger"
        action={
          <div className="flex gap-2">
            <Btn className="px-2 py-1 text-xs" onClick={download}>
              Export JSON
            </Btn>
            <label className="cursor-pointer rounded-xl border border-line bg-panel-2 px-2 py-1 text-xs">
              Import
              <input
                type="file"
                accept="application/json"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  if (!file) return
                  void file.text().then(async (txt) => {
                    const parsed = JSON.parse(txt) as { entries?: typeof journal }
                    await replaceJournal(parsed.entries ?? [])
                    await refreshJournal()
                  })
                }}
              />
            </label>
          </div>
        }
      >
        <div className="max-h-[480px] space-y-2 overflow-auto">
          {journal.map((e) => (
            <div key={e.id} className="rounded-xl border border-line bg-panel-2 p-3 text-sm">
              <div className="flex justify-between">
                <span>
                  {e.kind} · {e.asset} · {e.direction}
                </span>
                <span className="text-muted">{e.status}</span>
              </div>
              <div className="mt-1 text-xs text-muted">
                {e.notes} {typeof e.pnl === 'number' ? `· P&L ${fmtUsd(e.pnl)}` : ''}
              </div>
              {e.mistakeTags.length ? <div className="mt-1 text-[11px] text-gold">Tags: {e.mistakeTags.join(', ')}</div> : null}
            </div>
          ))}
          {!journal.length && (
            <div className="border border-white/8 p-4 text-sm text-slate-200">
              No journal rows yet. Open Markets, review the conditional or active setup, and use Paper Test Setup to start the ledger.
            </div>
          )}
        </div>
      </Panel>
    </div>
  )
}
