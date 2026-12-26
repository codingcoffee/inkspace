import { httpAdapter, mockAdapter, type InkspaceOptions } from '@inkspace/core'

const ADJECTIVES = ['Curious', 'Brave', 'Calm', 'Clever', 'Swift', 'Gentle', 'Bright', 'Bold', 'Witty', 'Merry']
const ANIMALS = ['Otter', 'Falcon', 'Panda', 'Fox', 'Heron', 'Lynx', 'Koala', 'Orca', 'Raven', 'Gecko']

/** A friendly name per browser, remembered across reloads. */
function demoUserName(): string {
  const saved = localStorage.getItem('inkspace-demo-name')
  if (saved) return saved
  const pick = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)]!
  const name = `${pick(ADJECTIVES)} ${pick(ANIMALS)}`
  localStorage.setItem('inkspace-demo-name', name)
  return name
}

/**
 * Whether an inkspace server is behind this site. Locally (`bun run dev`, or the
 * runtime image) it is, so boards sync live and are saved. The public site is
 * static, so there the playground runs in the browser only.
 */
export const serverAvailable: Promise<boolean> = fetch('/api/health', { headers: { accept: 'application/json' } })
  .then((r) => r.ok && (r.headers.get('content-type') ?? '').includes('json'))
  .catch(() => false)

/** True when boards sync through the server; false offline or with ?offline. */
export const online = !new URLSearchParams(location.search).has('offline') && (await serverAvailable)

/**
 * Options shared by every framework demo. With a server, all demos join the same
 * document (?doc=…, default "welcome"), so tabs running different frameworks edit
 * together live. Without one (or with ?offline) the board lives in this tab and
 * the AI panel uses a mock model; ?ai=mock forces the mock model anywhere.
 */
export function demoOptions(framework: string): InkspaceOptions {
  const params = new URLSearchParams(location.search)
  const docId = params.get('doc') ?? 'welcome'
  const wsProtocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
  return {
    // The theme picked in the menu is remembered; ?theme=dark forces one for this visit.
    theme: params.get('theme') ?? 'system',
    rememberTheme: params.has('theme') ? false : undefined,
    user: { name: params.get('name') ?? demoUserName() },
    sync: !online ? undefined : { url: `${wsProtocol}//${location.host}/sync`, docId },
    ui: {
      menuItems: () => [{ label: `Running: ${framework}`, disabled: true }],
      ai: { adapter: params.get('ai') === 'mock' || !online ? mockAdapter() : httpAdapter(), docId },
    },
  }
}
