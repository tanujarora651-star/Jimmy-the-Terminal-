import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import TerminalApp from './terminal/TerminalApp.tsx'
import { ErrorBoundary } from './components/ErrorBoundary'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary label="app" onReload={() => window.location.reload()}>
      <TerminalApp />
    </ErrorBoundary>
  </StrictMode>,
)
