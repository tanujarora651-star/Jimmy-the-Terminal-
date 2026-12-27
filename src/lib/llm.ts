import type { TradeSignal } from '../types'
import { safeLlmBaseUrl } from './safeUrl'

export async function enhanceDebateWithLlm(
  signal: TradeSignal,
  apiKey: string,
  baseUrl: string,
  model: string,
): Promise<string> {
  if (!apiKey.trim()) throw new Error('No LLM API key supplied')
  const safeBase = safeLlmBaseUrl(baseUrl)
  const prompt = `You are a risk-aware trading debate scribe. Summarize this quantitative multi-agent output in 120 words. Do not invent prices. Do not promise profits. Repeat that this is not financial advice.\n\n${JSON.stringify(
    {
      asset: signal.asset,
      symbol: signal.symbol,
      direction: signal.direction,
      entry: signal.entry,
      stop: signal.stopLoss,
      tps: signal.takeProfits,
      netRR: signal.netRR,
      votes: signal.votes.map((v) => ({ agent: v.agentName, direction: v.direction, thesis: v.thesis })),
    },
    null,
    2,
  )}`
  const res = await fetch(`${safeBase}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      temperature: 0.2,
      messages: [
        { role: 'system', content: 'Be precise, skeptical, and concise.' },
        { role: 'user', content: prompt },
      ],
    }),
  })
  if (!res.ok) throw new Error(`LLM HTTP ${res.status}`)
  const data = (await res.json()) as { choices?: { message?: { content?: string } }[] }
  return data.choices?.[0]?.message?.content?.trim() || 'LLM returned an empty summary.'
}
