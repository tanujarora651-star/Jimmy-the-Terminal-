import { Component, type ErrorInfo, type ReactNode } from 'react'

interface Props {
  children: ReactNode
  label: string
  onReload?: () => void
}

interface State {
  message: string
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { message: '' }

  static getDerivedStateFromError(error: unknown): State {
    return { message: error instanceof Error ? error.message : 'Something went wrong' }
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error(this.props.label, error, info.componentStack)
  }

  render() {
    if (!this.state.message) return this.props.children
    return (
      <div className="glass m-3 rounded-2xl p-4 text-sm" data-error-boundary={this.props.label}>
        <div className="font-semibold">Chart recovered from an error</div>
        <p className="mt-2 text-xs text-[#8A94A6]">{this.state.message}</p>
        <button
          className="mt-3 h-10 w-full rounded-xl bg-[#00F5A0] text-sm font-semibold text-[#05070D]"
          onClick={() => {
            this.setState({ message: '' })
            this.props.onReload?.()
          }}
        >
          Reload Chart
        </button>
      </div>
    )
  }
}
