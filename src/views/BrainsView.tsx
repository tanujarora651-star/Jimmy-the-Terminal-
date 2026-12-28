import { useEffect, useRef, useState } from 'react'
import { TradeSetupCard } from '../components/TradeSetupCard'
import { Btn, Panel, Pill } from '../components/ui'
import { fmtPrice } from '../lib/format'
import { enhanceDebateWithLlm } from '../lib/llm'
import { useApp } from '../state/AppState'

export function BrainsView() {
  const { signal, settings, recordSignal, style, setStyle } = useApp()
  const [llmText, setLlmText] = useState('')
  const [llmErr, setLlmErr] = useState('')

  const recordedId = useRef<string>('')
  useEffect(() => {
    if (!signal || recordedId.current === signal.id) return
    recordedId.current = signal.id
    void recordSignal(signal)
  }, [signal, recordSignal])

  if (!signal) return <Panel title="AI Brains">Waiting for live market data before agents can vote.</Panel>

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {(['scalp', 'intraday', 'swing'] as const).map((s) => (
          <Btn key={s} className={style === s ? 'border-gold text-gold' : ''} onClick={() => setStyle(s)}>
            {s}
          </Btn>
        ))}
      </div>

      <div className="hidden lg:block">
        <TradeSetupCard />
      </div>

      <Panel title="Evidence breakdown">
        <div className="space-y-2">
          {signal.factors.map((f) => (
            <div key={f.name}>
              <div className="mb-1 flex justify-between text-xs">
                <span>{f.name}</span>
                <span className="font-mono">{f.score}</span>
              </div>
              <div className="h-2 rounded bg-panel-2">
                <div className="h-2 rounded bg-gold" style={{ width: `${Math.min(100, f.score)}%` }} />
              </div>
              <p className="mt-1 text-xs text-muted">{f.detail}</p>
            </div>
          ))}
        </div>
      </Panel>

      <Panel title="Agent votes">
        <div className="grid gap-2 lg:grid-cols-2">
          {signal.votes.map((v) => (
            <div key={v.agentId} className="rounded-xl border border-line bg-panel-2 p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="text-sm font-medium">{v.agentName}</div>
                <Pill tone={v.direction === 'LONG' ? 'long' : v.direction === 'SHORT' ? 'short' : 'muted'}>{v.veto ? 'VETO' : v.direction}</Pill>
              </div>
              <p className="mt-2 text-xs text-muted">{v.thesis}</p>
              <ul className="mt-2 space-y-1 text-[11px] text-slate-300">
                {v.evidence.map((e) => (
                  <li key={e.label}>
                    {e.label}: <span className="font-mono">{e.value}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </Panel>

      <Panel title="Debate transcript">
        <ol className="space-y-2">
          {signal.transcript.map((t, i) => (
            <li key={`${t.speaker}-${i}`} className="rounded-xl border border-line bg-panel-2 p-3">
              <div className="text-xs text-gold">{t.speaker}</div>
              <p className="mt-1 text-sm">{t.text}</p>
            </li>
          ))}
        </ol>
        {settings.llmApiKey ? (
          <div className="mt-3">
            <Btn
              onClick={() => {
                setLlmErr('')
                void enhanceDebateWithLlm(signal, settings.llmApiKey, settings.llmBaseUrl, settings.llmModel)
                  .then(setLlmText)
                  .catch((err: unknown) => setLlmErr(err instanceof Error ? err.message : String(err)))
              }}
            >
              Ask optional LLM to narrate this debate
            </Btn>
            {llmText ? <p className="mt-2 text-sm text-slate-200">{llmText}</p> : null}
            {llmErr ? <p className="mt-2 text-sm text-short">{llmErr}</p> : null}
          </div>
        ) : (
          <p className="mt-3 text-xs text-muted">Native quantitative debate is running. Add an LLM key in Settings for optional natural-language narration.</p>
        )}
      </Panel>

      <div className="grid gap-3 lg:grid-cols-2">
        <Panel title="Confirmation">
          <ul className="list-disc space-y-1 pl-4 text-sm text-slate-300">
            {signal.confirmation.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
        </Panel>
        <Panel title="Invalidation & liquidity targets">
          <ul className="list-disc space-y-1 pl-4 text-sm text-slate-300">
            {signal.invalidation.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-muted">Liquidity targets: {signal.liquidityTargets.map((p) => fmtPrice(p)).join(', ') || 'none mapped'}</p>
        </Panel>
      </div>
    </div>
  )
}
