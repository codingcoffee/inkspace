import * as Y from 'yjs'
import { Awareness } from 'y-protocols/awareness'
import { Editor, type EditorOptions } from './editor/Editor'
import { NapkinProvider } from './sync/provider'
import { NapkinUI, type UIOptions } from './ui'

export interface SyncOptions {
  /** WebSocket base URL of a napkin server, e.g. wss://example.com/sync. */
  url: string
  /** Document id (letters, digits, - and _). */
  docId: string
  /** Extra query params for the connection, such as an auth token. */
  params?: Record<string, string>
}

export interface NapkinOptions extends Omit<EditorOptions, 'container'> {
  /** The built-in UI. `false` mounts a bare canvas; an object configures the parts. Default true. */
  ui?: boolean | UIOptions
  /** Collaborate live through a napkin server. */
  sync?: SyncOptions
}

export interface NapkinInstance {
  editor: Editor
  /** The built-in UI, when enabled. */
  ui: NapkinUI | null
  /** The live connection, when `sync` is set. */
  provider: NapkinProvider | null
  destroy(): void
}

/** Mount a napkin canvas (and, by default, its UI) into an element. */
export function createNapkin(container: HTMLElement, options: NapkinOptions = {}): NapkinInstance {
  const { ui: uiOption = true, sync, ...editorOptions } = options
  let provider: NapkinProvider | null = null
  if (sync) {
    const doc = editorOptions.doc ?? editorOptions.store?.ydoc ?? new Y.Doc()
    const awareness = editorOptions.awareness ?? new Awareness(doc)
    provider = new NapkinProvider({ url: sync.url, docId: sync.docId, params: sync.params, doc, awareness })
    Object.assign(editorOptions, { doc, awareness, createDefaultPage: false })
  }
  const editor = new Editor({ ...editorOptions, container })
  const ui = uiOption ? new NapkinUI(editor, uiOption === true ? {} : uiOption) : null
  const offs: (() => void)[] = []
  if (provider) {
    const p = provider
    const forcedReadOnly = !!options.readOnly
    offs.push(
      p.on('session', (info) => editor.readOnly.set(forcedReadOnly || info.readOnly)),
      p.on('synced', (synced) => {
        if (synced) editor.store.ensureDefaultPage('sync')
      }),
      p.on('auth-denied', (reason) => {
        // Edits made now could never be saved, so stop accepting them.
        editor.readOnly.set(true)
        const message = reason === 'document deleted' ? 'This board was deleted. Changes are no longer saved.' : `You can't open this board: ${reason}.`
        ui?.toast(message, { kind: 'error', duration: 10_000 })
      }),
    )
    if (ui) ui.setConnection(p)
  }
  return {
    editor,
    ui,
    provider,
    destroy() {
      for (const off of offs) off()
      ui?.destroy()
      editor.destroy()
      provider?.destroy()
    },
  }
}
