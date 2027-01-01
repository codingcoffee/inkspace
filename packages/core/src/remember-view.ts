/**
 * Remembers where someone left a board (page, position and zoom) and reopens it
 * there. Kept in localStorage, not in the document: each person has their own
 * view, and panning must not become a synced edit.
 */
import type { Camera, Editor } from './editor/Editor'
import { effect, untracked } from './signals'

/** The viewport's centre in page space, so the view stays centred in a window of another size. */
export interface SavedView {
  pageId: string
  cx: number
  cy: number
  z: number
}

export interface RememberViewOptions {
  /** localStorage key. */
  key: string
  /** Reopen at the saved view, or fit the content when there is none. False only saves. */
  restore: boolean
  /** True while the camera isn't the user's own, e.g. when presenting: nothing is saved. */
  paused?: () => boolean
}

type ViewEditor = Pick<Editor, 'camera' | 'viewportSize' | 'pageId' | 'setCamera' | 'setPage' | 'getPageShapes' | 'zoomToFit'> & {
  store: Pick<Editor['store'], 'getPage'>
}

const SAVE_DELAY = 300

/**
 * Restores the camera right away. Call `ready()` once the document has loaded: it
 * restores the page (which has to exist first) and starts saving.
 */
export function rememberView(editor: ViewEditor, { key, restore, paused = () => false }: RememberViewOptions) {
  let target = restore ? readView(key) : null
  let fitPending = false
  let ready = false
  let pending: SavedView | null = null
  let timer: ReturnType<typeof setTimeout> | undefined

  // Every camera move makes a new object, so a different one means someone else moved it.
  let placed: Camera = editor.camera.peek()
  const untouched = () => editor.camera.peek() === placed
  const hasSize = () => editor.viewportSize.peek().w > 0 && editor.viewportSize.peek().h > 0

  const currentView = (): SavedView => {
    const { w, h } = editor.viewportSize.peek()
    const c = editor.camera.peek()
    return { pageId: editor.pageId.peek(), cx: w / 2 / c.z - c.x, cy: h / 2 / c.z - c.y, z: c.z }
  }

  // Runs again when the size changes: a board can mount hidden or before layout settles.
  const place = () => {
    if (!hasSize() || paused() || !untouched()) return
    if (fitPending) {
      fitPending = false
      if (!editor.getPageShapes().length) return
      editor.zoomToFit(false)
      target = currentView()
    } else if (target) {
      const { w, h } = editor.viewportSize.peek()
      editor.setCamera({ x: w / 2 / target.z - target.cx, y: h / 2 / target.z - target.cy, z: target.z })
    }
    placed = editor.camera.peek()
  }

  const flush = () => {
    clearTimeout(timer)
    if (pending) writeView(key, pending)
    pending = null
  }

  const record = () => {
    // A hidden board has no centre; keep the last view it had.
    if (!ready || fitPending || !hasSize() || paused()) return
    pending = currentView()
    clearTimeout(timer)
    timer = setTimeout(flush, SAVE_DELAY)
  }

  const offs = [
    effect(() => {
      editor.viewportSize.get()
      untracked(place)
    }),
    effect(() => {
      editor.camera.get()
      editor.viewportSize.get()
      editor.pageId.get()
      untracked(record)
    }),
  ]
  const win = typeof window === 'undefined' ? null : window
  win?.addEventListener('pagehide', flush)

  return {
    ready() {
      if (ready) return
      if (target && editor.store.getPage(target.pageId)) {
        if (target.pageId !== editor.pageId.peek()) editor.setPage(target.pageId)
      } else if (restore) {
        // First visit, or the page is gone.
        target = null
        fitPending = true
        place()
        // Someone already moved the camera: leave it there.
        if (!untouched()) fitPending = false
      }
      ready = true
      record()
    },
    destroy() {
      for (const off of offs) off()
      win?.removeEventListener('pagehide', flush)
      flush()
    },
  }
}

function readView(key: string): SavedView | null {
  try {
    const v = JSON.parse(globalThis.localStorage?.getItem(key) ?? 'null')
    const ok = v && typeof v.pageId === 'string' && [v.cx, v.cy, v.z].every(Number.isFinite) && v.z > 0
    return ok ? { pageId: v.pageId, cx: v.cx, cy: v.cy, z: v.z } : null
  } catch {
    return null // storage can be blocked, or hold something that isn't ours
  }
}

function writeView(key: string, view: SavedView) {
  try {
    globalThis.localStorage?.setItem(key, JSON.stringify(view))
  } catch {
    // ignore: the board just opens at its default view next time
  }
}
