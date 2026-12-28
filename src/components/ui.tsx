import type { ButtonHTMLAttributes, ReactNode } from 'react'

export function Panel({ title, action, children, className = '' }: { title?: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-2xl border border-line/80 bg-panel p-4 shadow-[0_0_0_1px_rgba(255,255,255,0.02)] ${className}`}>
      {(title || action) && (
        <div className="mb-3 flex items-center justify-between gap-3">
          {title ? <h2 className="text-[13px] font-semibold tracking-[0.08em] text-slate-100 uppercase">{title}</h2> : <span />}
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
  return <span className={`inline-flex min-h-7 items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold tracking-wide ${map[tone]}`}>{children}</span>
}

export function Btn({ children, className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      className={`inline-flex min-h-11 items-center justify-center rounded-xl border border-line bg-panel-2 px-3 py-2 text-sm font-medium text-slate-100 transition active:scale-[0.99] disabled:opacity-40 ${className}`}
      {...props}
    >
      {children}
    </button>
  )
}

export function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="min-w-0 rounded-xl border border-line/80 bg-panel-2 px-3 py-2.5">
      <div className="text-[10px] uppercase tracking-[0.14em] text-muted">{label}</div>
      <div className="num mt-1 break-words font-mono text-sm text-slate-50">{value}</div>
      {hint ? <div className="mt-1 break-words text-[11px] leading-4 text-muted">{hint}</div> : null}
    </div>
  )
}
