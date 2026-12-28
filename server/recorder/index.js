import fs from 'node:fs'
import path from 'node:path'

const file = process.env.RECORDER_PATH || path.join('server', 'recorder', 'events.jsonl')

export function recordEvent(event) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.appendFileSync(file, `${JSON.stringify(event)}\n`)
}

if (import.meta.url === `file://${process.argv[1]}`) {
  recordEvent({ seq: 1, tsRecv: Date.now(), note: 'recorder scaffold ready' })
  console.log(`wrote ${file}`)
}
