import type { SetupRecord } from './setup'

export interface LlmKeys {
  claude: string
  grok: string
}

export interface LlmAudit {
  claude: string
  grok: string
  error: string
}

function promptFor(setup: SetupRecord): string {
  const brains = setup.brains
  return [
    `Audit this paper setup. Do not invent prices.`,
    `${setup.sym} ${setup.side} entry ${setup.entry} SL ${setup.sl} TP ${setup.tps.join('/')} status ${setup.status}`,
    brains ? `Claude ${brains.claude.verdict} ${brains.claude.score}: ${brains.claude.evidence.join('; ')}` : 'Claude brain unavailable',
    brains ? `Grok ${brains.grok.verdict} ${brains.grok.score}: ${brains.grok.evidence.join('; ')}` : 'Grok brain unavailable',
    brains ? `Debate: ${brains.debate.take} | ${brains.debate.kill}` : '',
    'Reply with verdict LONG/SHORT/WAIT, one supporting point, and one invalidation.',
  ].join('\n')
}

function explain(name: string, status: number): string {
  if (status === 401 || status === 403) return `${name} rejected the API key. Check it in Settings.`
  if (status === 429) return `${name} is rate limited or out of credit.`
  return `${name} did not answer (HTTP ${status}).`
}

async function askClaude(key: string, prompt: string): Promise<string> {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': key,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
    },
    body: JSON.stringify({
      model: 'claude-haiku-5-5',
      max_tokens: 600,
      messages: [{ role: 'user', content: prompt }],
    }),
  })
  if (!res.ok) throw new Error(explain('Claude', res.status))
  const json = (await res.json()) as { content?: { text?: string }[] }
  return json.content?.find((part) => part.text)?.text?.trim() || 'Claude returned an empty audit.'
}

async function askGrok(key: string, prompt: string): Promise<string> {
  const res = await fetch('https://api.x.ai/v1/chat/completions', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${key}`,
    },
    body: JSON.stringify({
      model: 'grok-4.7',
      max_completion_tokens: 3000,
      messages: [{ role: 'user', content: prompt }],
    }),
  })
  if (!res.ok) throw new Error(explain('Grok', res.status))
  const json = (await res.json()) as { choices?: { message?: { content?: string } }[] }
  return json.choices?.[0]?.message?.content?.trim() || 'Grok returned an empty audit.'
}

export async function runLiveAudit(setup: SetupRecord, keys: LlmKeys): Promise<LlmAudit> {
  const prompt = promptFor(setup)
  const out: LlmAudit = { claude: '', grok: '', error: '' }
  const jobs: Promise<void>[] = []
  if (keys.claude) {
    jobs.push(askClaude(keys.claude, prompt).then((text) => { out.claude = text }).catch((err: unknown) => {
      out.error = err instanceof Error ? err.message : 'Claude audit failed'
    }))
  }
  if (keys.grok) {
    jobs.push(askGrok(keys.grok, prompt).then((text) => { out.grok = text }).catch((err: unknown) => {
      out.error = [out.error, err instanceof Error ? err.message : 'Grok audit failed'].filter(Boolean).join(' · ')
    }))
  }
  if (!jobs.length) out.error = 'Add a Claude or Grok API key in Settings to run a live audit.'
  await Promise.all(jobs)
  return out
}

export function loadLlmKeys(): LlmKeys {
  try {
    return {
      claude: localStorage.getItem('jimmy.claudeKey') || '',
      grok: localStorage.getItem('jimmy.grokKey') || '',
    }
  } catch {
    return { claude: '', grok: '' }
  }
}

export function saveLlmKeys(keys: LlmKeys): void {
  localStorage.setItem('jimmy.claudeKey', keys.claude)
  localStorage.setItem('jimmy.grokKey', keys.grok)
}
