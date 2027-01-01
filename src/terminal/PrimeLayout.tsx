import { useRef, useState } from 'react'
import { addPreset, applyPreset, chartOf, exportPresets, importPresets, matches, removePreset, renamePreset, resetChart, updatePreset, withChart, MAX_NAME, type Store } from '../core/layout'
import { ABOUT, GROUPS, INDICATORS, NOTHING, PANES, allOnPrice, whyNot, type Available, type IndicatorId, type IndicatorSet } from '../core/prime/indicators'
import { PANE_SHARE } from './ChartPane'

type SetOn = (fn: (on: IndicatorSet) => IndicatorSet) => void
interface SwitchProps { on: IndicatorSet; setOn: SetOn; have: Available }
const pill = (on: boolean) => (on ? 'bg-[#00F5A0]/12 text-[#00F5A0] ring-1 ring-[#00F5A0]/40' : 'bg-[#101826] text-[#8A94A6]')

function Switch({ id, on, setOn, have, quick }: SwitchProps & { id: IndicatorId; quick?: boolean }) {
  const why = whyNot(id, have)
  const shown = on[id] && !why
  const look = quick ? `rounded-full px-3 py-1.5 text-[11px] ${shown ? 'bg-[#00D9FF]/12 text-[#00D9FF] shadow-[0_0_12px_rgba(0,217,255,0.25)]' : 'glass text-[#8A94A6]'}` : `min-h-9 rounded-full px-3 text-xs ${pill(shown)}`
  return (
    <button type="button" data-indicator={id} data-why={why || undefined} aria-pressed={shown} disabled={Boolean(why)} title={why ? `${ABOUT[id].about}. ${why}.` : ABOUT[id].about} onClick={() => setOn((now) => ({ ...now, [id]: !now[id] }))} className={`shrink-0 whitespace-nowrap disabled:opacity-45 ${look}`}>
      {shown && !quick ? '✓ ' : ''}{ABOUT[id].label}
    </button>
  )
}

/** The quick row above the chart on a wide screen. */
export function PrimeChips(p: SwitchProps) {
  return (
    <div className="relative" data-quick-indicators="1">
      <div className="no-scrollbar flex gap-1 overflow-x-auto pr-6">
        {INDICATORS.map((id) => <Switch key={id} id={id} quick {...p} />)}
        <button type="button" onClick={() => p.setOn(() => NOTHING)} className="glass shrink-0 rounded-full px-3 py-1.5 text-[11px] text-[#8A94A6]">Clean</button>
        <button type="button" onClick={() => p.setOn(allOnPrice)} className="shrink-0 rounded-full bg-[#8B5CF6]/16 px-3 py-1.5 text-[11px] text-[#8B5CF6]">Full Pro</button>
      </div>
      <div className="pointer-events-none absolute inset-y-0 right-0 w-6 bg-gradient-to-l from-[#05070D] to-transparent" />
    </div>
  )
}

export function PrimeIndicators(p: SwitchProps) {
  return (
    <section data-indicator-sheet="1" aria-label="Indicators" className="glass max-h-[42dvh] space-y-3 overflow-y-auto overscroll-contain rounded-2xl p-3 lg:max-h-none">
      {GROUPS.map((g) => {
        const off = g.ids.map((id) => [id, whyNot(id, p.have)] as const).filter(([, why]) => why)
        return (
          <div key={g.name} role="group" aria-label={g.name}>
            <h3 className="mb-1.5 text-[11px] text-[#8A94A6]">{g.name}</h3>
            <div className="flex flex-wrap gap-1.5">{g.ids.map((id) => <Switch key={id} id={id} {...p} />)}</div>
            {off.map(([id, why]) => <p key={id} data-reason={id} className="mt-1 text-[11px] text-[#FFB800]">{ABOUT[id].label}: {why.charAt(0).toLowerCase() + why.slice(1)}.</p>)}
          </div>
        )
      })}
      <div className="flex items-center gap-1.5">
        <button type="button" data-clean="1" onClick={() => p.setOn(() => NOTHING)} className="min-h-9 rounded-full bg-[#101826] px-3 text-xs text-[#8A94A6]">Clean</button>
        <button type="button" data-full="1" onClick={() => p.setOn(allOnPrice)} className="min-h-9 shrink-0 whitespace-nowrap rounded-full bg-[#8B5CF6]/16 px-3 text-xs text-[#8B5CF6]">Full Pro</button>
        <p className="min-w-0 text-[11px] text-[#8A94A6]">These change the picture only, never the plans. “est.” means estimated from candles.</p>
      </div>
    </section>
  )
}

const HEIGHTS = [['Small', 0.13], ['Medium', PANE_SHARE], ['Large', 0.36]] as const
const plain = 'min-h-9 shrink-0 rounded-xl bg-[#171E2B] px-2.5 text-xs disabled:opacity-40'

/** `move` is called when the chart has to go to another saved view. */
export function LayoutSheet({ store, change, latest, problem, phone, replay, move }: { replay: boolean; store: Store; change: (fn: (s: Store) => Store) => void; latest: () => Store; problem: string; phone: boolean; move: () => void }) {
  const chart = chartOf(store)
  const [name, setName] = useState('')
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null)
  const [asking, setAsking] = useState('')
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null)
  const file = useRef<HTMLInputElement>(null)
  const say = (text: string, bad = false) => setNote({ text, bad })
  const attempt = (result: Store | string, done: string): boolean => {
    if (typeof result === 'string') {
      say(result, true)
      return false
    }
    change(() => result)
    say(done)
    return true
  }
  const option = (key: 'grid' | 'log' | 'tall', label: string) => <button type="button" data-option={key} aria-pressed={chart[key]} onClick={() => change((s) => withChart(s, { [key]: !chart[key] }))} className={`min-h-9 rounded-full px-3 text-xs ${pill(chart[key])}`}>{chart[key] ? '✓ ' : ''}{label}</button>
  const size = (share: number) => PANES.every((id) => Math.abs((chart.sizes[id] ?? PANE_SHARE) - share) < 0.002)
  const download = () => {
    const url = URL.createObjectURL(new Blob([exportPresets(store)], { type: 'application/json' }))
    const a = Object.assign(document.createElement('a'), { href: url, download: 'jimmy-prime-layouts.json' })
    a.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  const read = async (f: File | undefined) => {
    if (!f) return
    const got = f.size > 200_000 ? 'This file is too large' : importPresets(latest(), await f.text(), phone)
    if (typeof got === 'string') return say(got, true)
    change(() => got.store)
    say(`${got.added} added${got.skipped ? `, ${got.skipped} could not be used` : ''}`)
  }
  return (
    <section data-layout-sheet="1" aria-label="Chart layout" className="glass space-y-3 rounded-2xl p-3">
      <div>
        <h3 className="text-sm font-semibold">Layout for {store.market}</h3>
        <p data-layout-saved={problem ? '0' : '1'} className={`text-[11px] ${problem ? 'text-[#FFB800]' : 'text-[#8A94A6]'}`}>{problem || 'Saved by itself on this device: timeframe, indicators, panels, zoom and scroll.'}</p>
      </div>
      <div className="flex flex-wrap gap-1.5">{option('grid', 'Grid')}{option('log', 'Log scale')}{option('tall', 'Taller chart')}</div>
      <div role="group" aria-label="Panel height" className="flex flex-wrap items-center gap-1.5">
        <span className="text-[11px] text-[#8A94A6]">Panels</span>
        {HEIGHTS.map(([label, share]) => <button key={label} type="button" data-panel-size={label} aria-pressed={size(share)} onClick={() => change((s) => withChart(s, { sizes: Object.fromEntries(PANES.map((id) => [id, share])) }))} className={`min-h-9 rounded-full px-3 text-xs ${pill(size(share))}`}>{label}</button>)}
      </div>

      <div className="border-t border-white/10 pt-3">
        <h3 className="mb-1.5 text-[11px] text-[#8A94A6]">My layouts, for any market</h3>
        <ul className="space-y-1.5">
          {store.presets.map((p) => (
            <li key={p.id} data-preset={p.name} className="rounded-xl bg-[#0B1220] p-2">
              {renaming?.id === p.id ? (
                <form className="flex gap-1.5" onSubmit={(e) => { e.preventDefault(); if (attempt(renamePreset(latest(), p.id, renaming.name), 'Renamed')) setRenaming(null) }}>
                  <input autoFocus aria-label="New name" maxLength={MAX_NAME} value={renaming.name} onChange={(e) => setRenaming({ id: p.id, name: e.target.value })} className="h-9 min-w-0 flex-1 rounded-xl bg-[#171E2B] px-3 text-base lg:text-xs" />
                  <button className={plain}>Save name</button>
                  <button type="button" className={plain} onClick={() => setRenaming(null)}>Cancel</button>
                </form>
              ) : asking === p.id ? (
                <div role="alertdialog" aria-label={`Delete ${p.name}`} className="flex flex-wrap items-center gap-1.5">
                  <span className="min-w-0 flex-1 truncate text-xs">Delete “{p.name}”?</span>
                  <button type="button" data-confirm-delete="1" className="min-h-9 rounded-xl bg-[#FF3B6B]/16 px-3 text-xs text-[#FF3B6B]" onClick={() => { change((s) => removePreset(s, p.id)); setAsking(''); say('Deleted') }}>Delete</button>
                  <button type="button" autoFocus className={plain} onClick={() => setAsking('')}>Keep</button>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-1.5">
                  <button type="button" data-load="1" aria-pressed={matches(store, p)} onClick={() => { change((s) => applyPreset(s, p.id)); move(); say(`“${p.name}” is on the chart`) }} className={`min-h-9 min-w-[5rem] flex-1 truncate rounded-xl px-3 text-left text-xs font-semibold ${matches(store, p) ? 'bg-[#00F5A0]/12 text-[#00F5A0]' : 'bg-[#171E2B]'}`}>{matches(store, p) ? '✓ ' : ''}{p.name}</button>
                  <button type="button" aria-label={`Update ${p.name} to this chart`} className={plain} onClick={() => { change((s) => updatePreset(s, p.id, replay)); say(`“${p.name}” now matches this chart`) }}>Update</button>
                  <button type="button" aria-label={`Rename ${p.name}`} className={plain} onClick={() => { setRenaming({ id: p.id, name: p.name }); setAsking('') }}>Rename</button>
                  <button type="button" aria-label={`Delete ${p.name}`} className={plain} onClick={() => { setAsking(p.id); setRenaming(null) }}>Delete</button>
                </div>
              )}
            </li>
          ))}
        </ul>
        <form className="mt-1.5 flex gap-1.5" onSubmit={(e) => { e.preventDefault(); if (attempt(addPreset(latest(), name, replay), 'Saved')) setName('') }}>
          <input data-layout-name="1" aria-label="Name for this layout" placeholder="Name this layout" maxLength={MAX_NAME} value={name} onChange={(e) => setName(e.target.value)} className="h-9 min-w-0 flex-1 rounded-xl bg-[#171E2B] px-3 text-base placeholder:text-[#8A94A6] lg:text-xs" />
          <button className="min-h-9 rounded-xl bg-[#00F5A0]/12 px-4 text-xs text-[#00F5A0]">Save</button>
        </form>
        <p role="status" data-layout-note="1" className={`mt-1 min-h-4 text-[11px] ${note?.bad ? 'text-[#FF3B6B]' : 'text-[#8A94A6]'}`}>{note?.text}</p>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 border-t border-white/10 pt-3">
        {asking === 'reset' ? (
          <div role="alertdialog" aria-label="Reset this chart" className="flex w-full flex-wrap items-center gap-1.5">
            <span className="min-w-0 flex-1 text-xs">Put {store.market} back to the standard look?</span>
            <button type="button" data-confirm-reset="1" className="min-h-9 rounded-xl bg-[#FF3B6B]/16 px-3 text-xs text-[#FF3B6B]" onClick={() => { change((s) => resetChart(s, phone)); move(); setAsking(''); say('Standard look. Your saved layouts are still here') }}>Reset</button>
            <button type="button" autoFocus className={plain} onClick={() => setAsking('')}>Keep</button>
          </div>
        ) : (
          <>
            <button type="button" data-reset-layout="1" className={plain} onClick={() => { setAsking('reset'); setRenaming(null) }}>Reset chart</button>
            <button type="button" data-export="1" className={plain} disabled={!store.presets.length} onClick={download}>Export</button>
            <button type="button" className={plain} onClick={() => file.current?.click()}>Import</button>
            <input ref={file} data-import="1" type="file" accept="application/json,.json" aria-label="Layout file" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; void read(f) }} />
          </>
        )}
      </div>
    </section>
  )
}
