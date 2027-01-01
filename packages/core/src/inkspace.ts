import * as Y from 'yjs'
import { Awareness } from 'y-protocols/awareness'
import { Editor, type EditorOptions } from './editor/Editor'
import { InkspaceProvider } from './sync/provider'
import { sessionCanComment } from './sync/protocol'
import { InkspaceUI, type UIOptions } from './ui'
import { THEMES } from './shapes/styles'
import { effect } from './signals'
import { rememberView as startRememberingView } from './remember-view'

export interface SyncOptions {
  /** WebSocket base URL of an inkspace server, e.g. wss://example.com/sync. */
  url: string
  /** Document id (letters, digits, - and _). */
  docId: string
  /** Extra query params for the connection, such as an auth token. */
  params?: Record<string, string>
}

export interface InkspaceOptions extends Omit<EditorOptions, 'container'> {
  /** The built-in UI. `false` mounts a bare canvas; an object configures the parts. Default true. */
  ui?: boolean | UIOptions
  /** Collaborate live through an inkspace server. */
  sync?: SyncOptions
  /**
   * Remember the theme the user picks (light, dark, …) across reloads, in localStorage under this key.
   * A remembered choice wins over `theme`, which then only sets the first-visit default.
   * `false` turns this off. Default 'inkspace:theme'.
   */
  rememberTheme?: string | false
  /**
   * Reopen the board where this person left it (page, position and zoom), saved in localStorage
   * under this key. Use a different key for each board. The first visit fits the content.
   * An explicit `camera` wins over the saved view. `false` turns this off.
   * Default `inkspace:view:<docId>` with `sync`, off without it.
   */
  rememberView?: string | false
}

export interface InkspaceInstance {
  editor: Editor
  /** The built-in UI, when enabled. */
  ui: InkspaceUI | null
  /** The live connection, when `sync` is set. */
  provider: InkspaceProvider | null
  destroy(): void
}

/** Mount an inkspace canvas (and, by default, its UI) into an element. */
export function createInkspace(container: HTMLElement, options: InkspaceOptions = {}): InkspaceInstance {
  // An app that hides the Theme menu runs its own theme switch: don't restore ours over it.
  const themeMenuOff = typeof options.ui === 'object' && options.ui.themeMenu === false
  const { ui: uiOption = true, sync, rememberTheme = themeMenuOff ? false : 'inkspace:theme', rememberView = sync ? `inkspace:view:${sync.docId}` : false, ...editorOptions } = options
  const stored = rememberTheme ? readStoredTheme(rememberTheme) : null
  if (stored) editorOptions.theme = stored
  let provider: InkspaceProvider | null = null
  if (sync) {
    const doc = editorOptions.doc ?? editorOptions.store?.ydoc ?? new Y.Doc()
    const awareness = editorOptions.awareness ?? new Awareness(doc)
    provider = new InkspaceProvider({ url: sync.url, docId: sync.docId, params: sync.params, doc, awareness })
    Object.assign(editorOptions, { doc, awareness, createDefaultPage: false })
  }
  const editor = new Editor({ ...editorOptions, container })
  const ui = uiOption ? new InkspaceUI(editor, uiOption === true ? {} : uiOption) : null
  const offs: (() => void)[] = []
  if (rememberTheme) {
    let first = true
    offs.push(effect(() => {
      const name = editor.themeName.get()
      if (first) return void (first = false)
      if (isThemeName(name)) writeStoredTheme(rememberTheme, name)
    }))
  }
  if (provider) {
    const p = provider
    const forcedReadOnly = !!options.readOnly
    const mayComment = options.canComment ?? !options.readOnly
    offs.push(
      p.on('session', (info) => {
        editor.readOnly.set(forcedReadOnly || info.readOnly)
        editor.canComment.set(mayComment && sessionCanComment(info))
        // Comments and cursors carry the name the server knows; use it here too, so a
        // server that checks comment authors accepts ours.
        if (info.user && info.user.id !== 'anonymous') {
          editor.user.set({ ...editor.user.peek(), id: info.user.id, name: info.user.name, ...(info.user.color ? { color: info.user.color } : {}) })
        }
      }),
      p.on('synced', (synced) => {
        if (synced) editor.store.ensureDefaultPage('sync')
      }),
      p.on('auth-denied', (reason) => {
        // Edits made now could never be saved, so stop accepting them.
        editor.readOnly.set(true)
        editor.canComment.set(false)
        const message = reason === 'document deleted' ? 'This board was deleted. Changes are no longer saved.' : `You can't open this board: ${reason}.`
        ui?.toast(message, { kind: 'error', duration: 10_000 })
      }),
    )
    if (ui) ui.setConnection(p)
  }
  if (rememberView) {
    const view = startRememberingView(editor, {
      key: rememberView,
      restore: !editorOptions.camera,
      paused: () => !!ui?.presenter.active,
    })
    // After the listener above, so a new board already has its first page.
    if (provider) offs.push(provider.on('synced', (synced) => synced && view.ready()))
    else view.ready()
    offs.push(view.destroy)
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

const isThemeName = (name: string) => name === 'system' || Object.hasOwn(THEMES, name)

function readStoredTheme(key: string): string | null {
  try {
    const v = globalThis.localStorage?.getItem(key)
    return v && isThemeName(v) ? v : null
  } catch {
    return null // storage can be blocked (privacy mode, sandboxed iframes)
  }
}

function writeStoredTheme(key: string, name: string) {
  try {
    globalThis.localStorage?.setItem(key, name)
  } catch {
    // ignore: the choice just won't survive a reload
  }
}
