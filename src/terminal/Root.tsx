import { lazy, Suspense, useState } from 'react'
import { BtcTerminal } from './BtcTerminal'

const OldTerminal = lazy(() => import('./TerminalApp'))

/** The app opens on the BTC strategy. The old terminal is only loaded when it is asked for. */
export function Root() {
  const [old, setOld] = useState(false)
  const swap = (next: boolean) => {
    setOld(next)
    window.scrollTo({ top: 0 })
  }
  if (!old) return <BtcTerminal onOld={() => swap(true)} />
  return (
    <>
      <button data-back="1" className="block w-full bg-[#00F5A0] pb-2 pt-[calc(0.5rem+env(safe-area-inset-top))] text-center text-xs font-semibold text-[#05070D]" onClick={() => swap(false)}>Back to the BTC strategy</button>
      <Suspense fallback={<p className="p-4 text-sm text-[#8A94A6]">Loading…</p>}>
        <OldTerminal />
      </Suspense>
    </>
  )
}
