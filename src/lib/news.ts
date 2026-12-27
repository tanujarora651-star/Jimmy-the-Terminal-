import type { CalendarEvent, NewsItem } from '../types'
import { fetchJson } from './http'

const BULL = [
  'etf inflow',
  'rate cut',
  'dovish',
  'approval',
  'adoption',
  'record high',
  'rally',
  'ceasefire',
  'stimulus',
  'soft landing',
  'inflows',
]
const BEAR = [
  'hack',
  'lawsuit',
  'rate hike',
  'hawkish',
  'inflation surge',
  'ban',
  'outflow',
  'war',
  'default',
  'liquidation',
  'selloff',
  'recession',
  'sanction',
]
const HIGH_IMPACT = ['fomc', 'fed', 'cpi', 'nfp', 'payroll', 'powell', 'inflation', 'gdp', 'war', 'etf', 'sec', 'opec', 'gold']

function scoreText(text: string): { sentiment: number; impact: number; tags: string[] } {
  const t = text.toLowerCase()
  let sentiment = 0
  const tags: string[] = []
  for (const w of BULL) {
    if (t.includes(w)) {
      sentiment += 0.18
      tags.push(w)
    }
  }
  for (const w of BEAR) {
    if (t.includes(w)) {
      sentiment -= 0.18
      tags.push(w)
    }
  }
  let impact = 0.25
  for (const w of HIGH_IMPACT) {
    if (t.includes(w)) {
      impact += 0.12
      tags.push(w)
    }
  }
  return {
    sentiment: Math.max(-1, Math.min(1, sentiment)),
    impact: Math.max(0.1, Math.min(1, impact)),
    tags: [...new Set(tags)].slice(0, 6),
  }
}

export async function loadNews(): Promise<{ items: NewsItem[]; sources: string[]; errors: string[] }> {
  const sources: string[] = []
  const errors: string[] = []
  const bag: NewsItem[] = []

  const jobs: { name: string; run: () => Promise<NewsItem[]> }[] = [
    {
      name: 'cryptocurrency.cv',
      run: async () => {
        const d = await fetchJson<{ articles: { title: string; link: string; description?: string; pubDate?: string; source?: string }[] }>(
          'https://cryptocurrency.cv/api/news?limit=30',
        )
        return (d.articles ?? []).map((a, i) => {
          const scored = scoreText(`${a.title} ${a.description || ''}`)
          return {
            id: `cv-${i}`,
            title: a.title,
            url: a.link,
            source: a.source || 'cryptocurrency.cv',
            publishedAt: Date.parse(a.pubDate || '') || Date.now(),
            summary: a.description || '',
            ...scored,
          }
        })
      },
    },
    {
      name: 'Equation News',
      run: async () => {
        const d = await fetchJson<{ items?: { no?: number; time?: string; source?: string; en?: string; zh?: string; url?: string }[] }>(
          'https://api.eqn.news/public/v1/news?limit=20',
        )
        return (d.items ?? []).map((a, i) => {
          const title = a.en || a.zh || 'Untitled'
          const scored = scoreText(title)
          return {
            id: `eqn-${a.no ?? i}`,
            title,
            url: a.url || 'https://eqn.news',
            source: a.source || 'Equation News',
            publishedAt: Date.parse(a.time || '') || Date.now(),
            summary: '',
            ...scored,
          }
        })
      },
    },
  ]

  const results = await Promise.allSettled(jobs.map((j) => j.run()))
  results.forEach((r, i) => {
    if (r.status === 'fulfilled' && r.value.length) {
      sources.push(jobs[i].name)
      bag.push(...r.value)
    } else if (r.status === 'rejected') {
      errors.push(`${jobs[i].name}: ${r.reason instanceof Error ? r.reason.message : String(r.reason)}`)
    }
  })

  const seen = new Set<string>()
  const items = bag
    .filter((n) => {
      const key = n.title.toLowerCase()
      if (seen.has(key) || !n.title) return false
      seen.add(key)
      return true
    })
    .sort((a, b) => b.publishedAt - a.publishedAt)
    .slice(0, 40)

  return { items, sources, errors }
}

export async function loadCalendar(): Promise<{ events: CalendarEvent[]; source: string; error?: string }> {
  // Public calendar JSON is not CORS-enabled for GitHub Pages, so the UI builds a macro watch from live headlines.
  return { events: [], source: 'headline-derived macro watch' }
}

export function calendarFromNews(items: NewsItem[]): CalendarEvent[] {
  const keys = [
    { re: /\b(fomc|fed|powell)\b/i, title: 'Fed / FOMC watch' },
    { re: /\bcpi|inflation\b/i, title: 'CPI / inflation watch' },
    { re: /\b(nfp|payroll|jobs report)\b/i, title: 'NFP / labor watch' },
    { re: /\b(gdp)\b/i, title: 'GDP watch' },
    { re: /\bgold|xau|bullion\b/i, title: 'Gold macro watch' },
  ]
  const events: CalendarEvent[] = []
  for (const key of keys) {
    const hit = items.find((n) => key.re.test(`${n.title} ${n.summary}`))
    if (!hit) continue
    events.push({
      title: `${key.title}: ${hit.title}`,
      country: 'USD',
      impact: hit.impact > 0.6 ? 'High' : 'Medium',
      date: hit.publishedAt,
      forecast: '',
      previous: '',
    })
  }
  return events
}

export function aggregateNewsBias(items: NewsItem[]): { sentiment: number; impact: number; headline: string } {
  if (!items.length) return { sentiment: 0, impact: 0, headline: 'No live headlines loaded' }
  const recent = items.slice(0, 18)
  const w = recent.reduce((s, n) => s + n.impact, 0) || 1
  const sentiment = recent.reduce((s, n) => s + n.sentiment * n.impact, 0) / w
  const impact = recent.reduce((s, n) => s + n.impact, 0) / recent.length
  const top = [...recent].sort((a, b) => b.impact - a.impact)[0]
  return { sentiment, impact, headline: top?.title ?? '' }
}
