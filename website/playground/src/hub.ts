import '@fontsource-variable/bricolage-grotesque'
import '@fontsource-variable/jetbrains-mono'
import '../../src/style.css'
import './hub.css'
import '../../src/nav'

const input = document.getElementById('doc') as HTMLInputElement
const saved = localStorage.getItem('inkspace-demo-doc')
input.value = new URLSearchParams(location.search).get('doc') ?? saved ?? 'welcome'

function sync() {
  const doc = input.checkValidity() ? input.value : 'welcome'
  localStorage.setItem('inkspace-demo-doc', doc)
  for (const a of document.querySelectorAll<HTMLAnchorElement>('a[data-path]')) {
    a.href = `${a.dataset.path}?doc=${encodeURIComponent(doc)}`
  }
}
input.addEventListener('input', sync)
document.getElementById('board')!.addEventListener('submit', (e) => e.preventDefault())
document.getElementById('fresh')!.addEventListener('click', () => {
  input.value = `board-${crypto.randomUUID().slice(0, 8)}`
  sync()
})
sync()

document.getElementById('mcp')!.textContent = `${location.origin}/mcp`

function status(id: string, ok: boolean, text: string) {
  document.getElementById(`s-${id}`)!.className = ok ? 'ok' : 'off'
  document.getElementById(`t-${id}`)!.textContent = text
}
const json = (r: Response) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status))))
fetch('/api/health')
  .then(json)
  .then((h: { storage: string }) => status('server', true, `connected · ${h.storage}`))
  .catch(() => {
    // No server (the public site is static): boards stay in the browser.
    status('server', false, 'none here: boards stay in your browser')
    status('ai', false, 'mock model (no server)')
    document.getElementById('intro-sync')!.hidden = true
    document.getElementById('intro-local')!.hidden = false
    document.getElementById('mcp-row')!.hidden = true
    document.getElementById('board')!.hidden = true
    document.getElementById('tips')!.hidden = true
  })
fetch('/api/ai/status')
  .then(json)
  .then((s: { enabled: boolean; model: string }) => status('ai', s.enabled, s.enabled ? `on · ${s.model}` : 'off: configure a provider in .env (or use ?ai=mock)'))
  .catch(() => {})
