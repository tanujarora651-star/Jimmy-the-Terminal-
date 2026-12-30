import { useApp } from '../state/AppState'

export function useFrozenSetup() {
  const { frozenSetup, signal } = useApp()
  return { setup: frozenSetup, signal }
}
