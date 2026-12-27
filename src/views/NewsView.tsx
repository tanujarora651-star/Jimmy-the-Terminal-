import { Panel, Pill } from '../components/ui'
import { fmtTime } from '../lib/format'
import { aggregateNewsBias } from '../lib/news'
import { safeHttpUrl } from '../lib/safeUrl'
import { useApp } from '../state/AppState'

export function NewsView() {
  const { news, newsSources, calendar, calendarSource } = useApp()
  const bias = aggregateNewsBias(news)
  return (
    <div className="space-y-3">
      <Panel title="Macro tape">
        <div className="flex flex-wrap gap-2">
          <Pill tone={bias.sentiment > 0.1 ? 'long' : bias.sentiment < -0.1 ? 'short' : 'muted'}>Sentiment {bias.sentiment.toFixed(2)}</Pill>
          <Pill tone="gold">Impact {bias.impact.toFixed(2)}</Pill>
          <Pill>{news.length} live headlines</Pill>
        </div>
        <p className="mt-2 text-xs text-muted">Sources: {newsSources.join(', ') || 'waiting for public feeds'}</p>
      </Panel>
      <Panel title="Economic calendar">
        <p className="mb-2 text-xs text-muted">Source: {calendarSource || 'unavailable'}</p>
        <div className="max-h-64 space-y-1 overflow-auto">
          {calendar.slice(0, 24).map((e, i) => (
            <div key={`${e.title}-${i}`} className="flex items-start justify-between gap-2 rounded-lg border border-line bg-panel-2 px-2 py-1 text-sm">
              <div>
                <div>{e.title}</div>
                <div className="text-[11px] text-muted">
                  {e.country} · {fmtTime(e.date)} · F {e.forecast || '—'} / P {e.previous || '—'}
                </div>
              </div>
              <Pill tone={e.impact === 'High' ? 'short' : e.impact === 'Medium' ? 'gold' : 'muted'}>{e.impact}</Pill>
            </div>
          ))}
          {!calendar.length && <div className="text-sm text-muted">No CPI/FOMC/NFP/gold headlines in the current tape. News scoring still runs from live headlines.</div>}
        </div>
      </Panel>
      <Panel title="Headlines">
        <div className="space-y-2">
          {news.map((n) => {
            const href = safeHttpUrl(n.url)
            const body = (
              <>
                <div className="flex items-center justify-between gap-2 text-[11px] text-muted">
                  <span>{n.source}</span>
                  <span>{fmtTime(n.publishedAt)}</span>
                </div>
                <div className="mt-1 text-sm text-slate-100">{n.title}</div>
                <div className="mt-1 flex gap-2 text-[11px]">
                  <span className={n.sentiment >= 0 ? 'text-long' : 'text-short'}>sent {n.sentiment.toFixed(2)}</span>
                  <span className="text-gold">impact {n.impact.toFixed(2)}</span>
                </div>
              </>
            )
            return href ? (
              <a key={n.id} href={href} target="_blank" rel="noopener noreferrer" className="block rounded-xl border border-line bg-panel-2 p-3 hover:border-gold/50">
                {body}
              </a>
            ) : (
              <div key={n.id} className="rounded-xl border border-line bg-panel-2 p-3">
                {body}
              </div>
            )
          })}
          {!news.length && <div className="text-sm text-muted">No headlines loaded yet.</div>}
        </div>
      </Panel>
    </div>
  )
}
