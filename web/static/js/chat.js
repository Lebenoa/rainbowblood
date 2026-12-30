// rainbowblood web chat bridge: SSE events in (web_patch), outbound commands out (drain via POST).
import { start } from './host.js'
import { EV } from './abi.js'

const KINDS = {
  text: 1, reasoning: 6, done: 2, sessions: 3, state: 4, error: 5,
  tool_call: 7, turn_started: 8, status: 9, session_changed: 10,
}

let ui = null
let drained = 0

function postJSON(path, body) {
  return fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }).catch(err => console.error('post', path, err))
}

async function pumpDrain() {
  if (!ui) return
  try {
    const cmd = ui.drain()
    if (!cmd) return
    drained++
    if (cmd.startsWith('PROMPT\t')) {
      await postJSON('/api/prompt', { text: cmd.slice(7) })
    } else if (cmd.startsWith('RESUME\t')) {
      await postJSON('/api/session', { path: cmd.slice(7) })
    }
  } catch (err) { console.error('drain', err) }
}

async function main() {
  let ok = false
  try {
    await start({
      onReady: win => {
        ui = win
        ok = true
        wireEvents()
      },
    })
  } catch (err) {
    const s = document.getElementById('surface')
    if (s) s.innerHTML = `<div style="color:#f88;padding:16px;font:14px/1.5 monospace">failed to start: ${String(err)}</div>`
    console.error('start', err)
    return
  }
}

function wireEvents() {
  const es = new EventSource('/api/events')
  es.onmessage = ev => {
    const kind = KINDS[ev.type] ?? 0
    if (kind) {
      try {
        ui.patch(kind, ev.data)
        ui.step(performance.now(), EV.tick, 0, 0, 0)
      } catch (err) { console.error('patch', kind, err) }
    }
  }
  es.onerror = () => {}
  setInterval(pumpDrain, 150)
}

main()
