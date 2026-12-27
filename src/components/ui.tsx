import type { ButtonHTMLAttributes, ReactNode } from 'react'

export function Panel({ title, action, children, className = '' }: { title?: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-2xl border border-line bg-panel p-3 sm:p-4 ${className}`}>
      {(title || action) && (
        <div className="mb-3 flex items-center justify-between gap-2">
          {title ? <h2 className="text-sm font-semibold tracking-wide text-slate-100">{title}</h2> : <span />}
          {action}
        </div>
      )}
      {children}
    </section>
  )
}

export function Pill({ children, tone = 'muted' }: { children: ReactNode; tone?: 'muted' | 'long' | 'short' | 'gold' | 'info' }) {
  const map = {
    muted: 'bg-panel-2 text-muted border-line',
    long: 'bg-long/15 text-long border-long/30',
    short: 'bg-short/15 text-short border-short/30',
    gold: 'bg-gold/15 text-gold border-gold/30',
    info: 'bg-info/15 text-info border-info/30',
  }
  return <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium ${map[tone]}`}>{children}</span>
}

export function Btn({ children, className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      className={`rounded-xl border border-line bg-panel-2 px-3 py-2 text-sm font-medium text-slate-100 active:scale-[0.99] disabled:opacity-40 ${className}`}
      {...props}
    >
      {children}
    </button>
  )
}

export function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="rounded-xl border border-line bg-panel-2 px-3 py-2">
      <div className="text-[11px] uppercase tracking-wider text-muted">{label}</div>
      <div className="mt-1 font-mono text-sm text-slate-50">{value}</div>
      {hint ? <div className="mt-1 text-[11px] text-muted">{hint}</div> : null}
    </div>
  )
}
