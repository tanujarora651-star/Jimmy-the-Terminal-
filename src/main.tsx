import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { Root } from './terminal/Root'
import { ErrorBoundary } from './components/ErrorBoundary'

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('./sw.js').catch(() => undefined)
  })
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary label="app" onReload={() => window.location.reload()}>
      <Root />
    </ErrorBoundary>
  </StrictMode>,
)
