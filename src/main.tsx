import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import TerminalApp from './terminal/TerminalApp.tsx'
import { ErrorBoundary } from './components/ErrorBoundary'

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('./sw.js').catch(() => undefined)
  })
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary label="app" onReload={() => window.location.reload()}>
      <TerminalApp />
    </ErrorBoundary>
  </StrictMode>,
)
