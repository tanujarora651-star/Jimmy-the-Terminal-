import { lazy, Suspense, useRef, useState, type ReactNode } from 'react'
import { BtcTerminal } from './BtcTerminal'

const OldTerminal = lazy(() => import('./TerminalApp'))
const PrimeTerminal = lazy(() => import('./PrimeTerminal'))
const GamaTerminal = lazy(() => import('./GamaTerminal'))

const PLACES = [
  { id: 'one', label: '1% strategy' },
  { id: 'prime', label: 'PRIME' },
  { id: 'gama', label: 'GAMA' },
  { id: 'old', label: 'Terminal' },
] as const
type Place = (typeof PLACES)[number]['id']

const KEY = 'jimmy.place'
function lastPlace(): Place {
  try {
    const saved = localStorage.getItem(KEY)
    return PLACES.find((p) => p.id === saved)?.id ?? 'one'
  } catch {
    return 'one'
  }
}

/**
 * The app opens on the 1% strategy the first time, and after that on the workspace that was last in use. The 1% strategy
 * is always loaded, as before. The other workspaces are loaded the first time they are opened and then stay
 * alive in the background at full width, so coming back finds the chart, the tab and the scroll position as they were.
 */
export function Root() {
  const [place, setPlace] = useState<Place>(lastPlace)
  const [opened, setOpened] = useState<Place[]>(() => [...new Set<Place>(['one', place])])
  const scroll = useRef<Partial<Record<Place, number>>>({})
  const go = (next: Place) => {
    if (next === place) return
    scroll.current[place] = window.scrollY
    setOpened((list) => (list.includes(next) ? list : [...list, next]))
    setPlace(next)
    try {
      localStorage.setItem(KEY, next)
    } catch {
      /* storage is optional */
    }
    requestAnimationFrame(() => window.scrollTo({ top: scroll.current[next] ?? 0 }))
  }
  const views: Record<Place, ReactNode> = { one: <BtcTerminal onOld={() => go('old')} />, prime: <PrimeTerminal />, gama: <GamaTerminal />, old: <OldTerminal /> }
  return (
    <>
      <nav data-top-nav="1" aria-label="Workspaces" className="fixed inset-x-0 top-0 z-40 border-b border-[rgba(148,163,184,0.14)] bg-[#090E18] pt-[env(safe-area-inset-top)]">
        <div className="grid h-11 grid-cols-4 lg:flex lg:gap-2 lg:px-4">
          {PLACES.map(({ id, label }) => (
            <button key={id} data-place={id} aria-current={place === id ? 'page' : undefined} onClick={() => go(id)} className={`relative whitespace-nowrap px-1 text-[13px] font-semibold lg:px-4 ${place === id ? 'text-[#00F5A0]' : 'text-[#8A94A6]'}`}>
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
