import { lazy, Suspense, useRef, useState, type ReactNode } from 'react'
import { BtcTerminal } from './BtcTerminal'

const OldTerminal = lazy(() => import('./TerminalApp'))
const PrimeTerminal = lazy(() => import('./PrimeTerminal'))

const PLACES = [
  { id: 'one', label: '1% strategy' },
  { id: 'prime', label: 'PRIME' },
  { id: 'old', label: 'Terminal' },
] as const
type Place = (typeof PLACES)[number]['id']

/**
 * The app opens on the 1% strategy. The other workspaces are loaded the first time they are opened and then stay
 * alive in the background at full width, so coming back finds the chart, the tab and the scroll position as they were.
 */
export function Root() {
  const [place, setPlace] = useState<Place>('one')
  const [opened, setOpened] = useState<Place[]>(['one'])
  const scroll = useRef<Partial<Record<Place, number>>>({})
  const go = (next: Place) => {
    if (next === place) return
    scroll.current[place] = window.scrollY
    setOpened((list) => (list.includes(next) ? list : [...list, next]))
    setPlace(next)
    requestAnimationFrame(() => window.scrollTo({ top: scroll.current[next] ?? 0 }))
  }
  const views: Record<Place, ReactNode> = { one: <BtcTerminal onOld={() => go('old')} />, prime: <PrimeTerminal />, old: <OldTerminal /> }
  return (
    <>
      <nav data-top-nav="1" aria-label="Workspaces" className="fixed inset-x-0 top-0 z-40 border-b border-[rgba(148,163,184,0.14)] bg-[#090E18] pt-[env(safe-area-inset-top)]">
        <div className="grid h-11 grid-cols-3 lg:flex lg:gap-2 lg:px-4">
          {PLACES.map(({ id, label }) => (
            <button key={id} data-place={id} aria-current={place === id ? 'page' : undefined} onClick={() => go(id)} className={`relative px-4 text-[13px] font-semibold ${place === id ? 'text-[#00F5A0]' : 'text-[#8A94A6]'}`}>
              {label}
              {place === id ? <span className="absolute inset-x-5 bottom-0 h-0.5 rounded-full bg-[#00F5A0]" /> : null}
            </button>
          ))}
        </div>
      </nav>
      <div className="h-[calc(2.75rem+env(safe-area-inset-top))]" />
      {opened.map((id) => (
        <div key={id} data-workspace={id} inert={place !== id} className={place === id ? '' : 'pointer-events-none invisible fixed inset-x-0 top-0 -z-10 h-dvh overflow-hidden'}>
          <Suspense fallback={<p className="p-4 text-sm text-[#8A94A6]">Loading…</p>}>{views[id]}</Suspense>
        </div>
      ))}
    </>
  )
}
