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
fetch('/api/health')
  .then((r) => r.json())
  .then((h: { storage: string }) => status('server', true, `connected · ${h.storage}`))
  .catch(() => status('server', false, 'not reachable: demos run offline'))
fetch('/api/ai/status')
  .then((r) => r.json())
  .then((s: { enabled: boolean; model: string }) => status('ai', s.enabled, s.enabled ? `on · ${s.model}` : 'off: configure a provider in .env (or use ?ai=mock)'))
  .catch(() => status('ai', false, 'unavailable'))
