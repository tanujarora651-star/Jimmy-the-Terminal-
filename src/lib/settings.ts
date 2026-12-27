import type { AgentWeights, RiskSettings } from '../types'

const SETTINGS_KEY = 'jimmy.settings.v1'
const WEIGHTS_KEY = 'jimmy.agentWeights.v1'

export const DEFAULT_SETTINGS: RiskSettings = {
  paperMode: true,
  accountEquity: 100,
  riskPerTradePct: 1,
  maxLeverage: 5,
  maxDrawdownPct: 20,
  makerFeeBps: 2,
  takerFeeBps: 4,
  slippageBps: 2,
  backendUrl: '',
  backendToken: '',
  llmApiKey: '',
  llmBaseUrl: 'https://api.openai.com/v1',
  llmModel: 'gpt-4o-mini',
  allowLiveAfterGate: false,
}

export const DEFAULT_WEIGHTS: AgentWeights = {
  smc: 1,
  liquidity: 1,
  news: 0.8,
  quant: 1,
  critic: 1.2,
}

export function loadSettings(): RiskSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY)
    if (!raw) return { ...DEFAULT_SETTINGS }
    return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) }
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
}

export function saveSettings(settings: RiskSettings): void {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings))
}

export function loadWeights(): AgentWeights {
  try {
    const raw = localStorage.getItem(WEIGHTS_KEY)
    if (!raw) return { ...DEFAULT_WEIGHTS }
    return { ...DEFAULT_WEIGHTS, ...JSON.parse(raw) }
  } catch {
    return { ...DEFAULT_WEIGHTS }
  }
}

export function saveWeights(weights: AgentWeights): void {
  localStorage.setItem(WEIGHTS_KEY, JSON.stringify(weights))
}
