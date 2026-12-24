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
 * Options shared by every framework demo. All demos join the same document
 * (?doc=…, default "welcome"), so tabs running different frameworks edit
 * together live. Add ?offline to run without the server, and ?ai=mock to try
 * the AI panel without a model (no API key needed).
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
    sync: params.has('offline') ? undefined : { url: `${wsProtocol}//${location.host}/sync`, docId },
    ui: {
      menuItems: () => [{ label: `Running: ${framework}`, disabled: true }],
      ai: { adapter: params.get('ai') === 'mock' || params.has('offline') ? mockAdapter() : httpAdapter(), docId },
    },
  }
}
