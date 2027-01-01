import { afterEach, beforeEach, expect, test } from 'bun:test'
import type { Camera } from '../src/editor/Editor'
import { rememberView, type RememberViewOptions } from '../src/remember-view'
import { atom } from '../src/signals'

const KEY = 'view'
const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
let data: Map<string, string>

beforeEach(() => {
  data = new Map()
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) },
  })
})
afterEach(() => {
  if (original) Object.defineProperty(globalThis, 'localStorage', original)
  else delete (globalThis as any).localStorage
})

/** The parts of Editor that rememberView uses, without a DOM. */
function open(opts: Partial<RememberViewOptions> & { w?: number; h?: number; pages?: string[]; shapes?: number } = {}) {
  const { w = 1000, h = 800, pages = ['p1', 'p2'], shapes = 1, ...rest } = opts
  const camera = atom<Camera>({ x: 0, y: 0, z: 1 }, (a, b) => a.x === b.x && a.y === b.y && a.z === b.z)
  const pageId = atom('p1')
  const viewportSize = atom({ w, h })
  const state = { pages, fits: 0 }
  const editor = {
    camera,
    pageId,
    viewportSize,
    setCamera: (c: Camera) => camera.set({ ...c }),
    setPage: (id: string) => pageId.set(id),
    getPageShapes: () => Array(shapes).fill({}),
    zoomToFit: () => {
      state.fits++
      camera.set({ x: -500, y: -500, z: 0.5 })
    },
    store: { getPage: (id: string) => (state.pages.includes(id) ? { id } : undefined) },
  }
  const view = rememberView(editor as any, { key: KEY, restore: true, ...rest })
  return { ...editor, view, state }
}
const save = (v: object) => data.set(KEY, JSON.stringify(v))
const saved = () => JSON.parse(data.get(KEY) ?? 'null')

test('reopens at the page, position and zoom it was left at', () => {
  const a = open()
  a.view.ready()
  a.setPage('p2')
  a.setCamera({ x: 30, y: -40, z: 2 })
  a.view.destroy()

  const b = open()
  expect(b.camera.peek()).toEqual({ x: 30, y: -40, z: 2 }) // before the document loads
  expect(b.pageId.peek()).toBe('p1')
  b.view.ready()
  expect(b.pageId.peek()).toBe('p2')
  expect(b.camera.peek()).toEqual({ x: 30, y: -40, z: 2 })
  expect(b.state.fits).toBe(0)
  b.view.destroy()
})

test('keeps the same centre in a window of another size', () => {
  save({ pageId: 'p1', cx: 100, cy: 50, z: 2 })
  const a = open({ w: 400, h: 200 })
  expect(a.camera.peek()).toEqual({ x: 0, y: 0, z: 2 })
  a.view.destroy()
})

test('waits for a size, and recentres on resize only until the camera moves', () => {
  save({ pageId: 'p1', cx: 100, cy: 50, z: 1 })
  const a = open({ w: 0, h: 0 })
  a.view.ready()
  a.viewportSize.set({ w: 400, h: 200 })
  expect(a.camera.peek()).toEqual({ x: 100, y: 50, z: 1 })
  a.viewportSize.set({ w: 600, h: 200 })
  expect(a.camera.peek()).toEqual({ x: 200, y: 50, z: 1 })
  a.setCamera({ x: 7, y: 7, z: 1 })
  a.viewportSize.set({ w: 800, h: 200 })
  expect(a.camera.peek()).toEqual({ x: 7, y: 7, z: 1 })
  a.view.destroy()
})

test('fits the content on a first visit, unless the camera already moved', () => {
  const a = open()
  expect(a.state.fits).toBe(0)
  a.view.ready()
  expect(a.state.fits).toBe(1)
  a.view.destroy()

  data.clear()
  const b = open()
  b.setCamera({ x: 5, y: 5, z: 1 })
  b.view.ready()
  expect(b.state.fits).toBe(0)
  b.view.destroy()
  expect(saved()).toEqual({ pageId: 'p1', cx: 495, cy: 395, z: 1 })
})

test('leaves an empty board where it is', () => {
  const a = open({ shapes: 0 })
  a.view.ready()
  expect(a.camera.peek()).toEqual({ x: 0, y: 0, z: 1 })
  a.view.destroy()
})

test('fits the content when the saved page is gone', () => {
  save({ pageId: 'deleted', cx: 9000, cy: 9000, z: 1 })
  const a = open()
  a.view.ready()
  expect(a.pageId.peek()).toBe('p1')
  expect(a.state.fits).toBe(1)
  a.view.destroy()
})

test('never saves before the document has loaded', () => {
  const before = { pageId: 'p2', cx: 1, cy: 2, z: 1 }
  save(before)
  const a = open()
  a.setCamera({ x: 99, y: 99, z: 1 })
  a.view.destroy()
  expect(saved()).toEqual(before)
})

test('does not save while paused or hidden', () => {
  let paused = false
  const a = open({ paused: () => paused })
  a.view.ready()
  a.setCamera({ x: 0, y: 0, z: 1 })
  paused = true
  a.setCamera({ x: 1000, y: 1000, z: 4 })
  paused = false
  a.viewportSize.set({ w: 0, h: 0 })
  a.view.destroy()
  expect(saved()).toEqual({ pageId: 'p1', cx: 500, cy: 400, z: 1 })
})

test('restore: false keeps the given camera but still saves', () => {
  save({ pageId: 'p2', cx: 1, cy: 2, z: 3 })
  const a = open({ restore: false })
  a.view.ready()
  expect(a.camera.peek()).toEqual({ x: 0, y: 0, z: 1 })
  expect(a.pageId.peek()).toBe('p1')
  expect(a.state.fits).toBe(0)
  a.view.destroy()
  expect(saved()).toEqual({ pageId: 'p1', cx: 500, cy: 400, z: 1 })
})

test('saves shortly after a move, without waiting for the board to close', async () => {
  const a = open()
  a.view.ready()
  a.setCamera({ x: 10, y: 20, z: 1 })
  await Bun.sleep(400)
  expect(saved()).toEqual({ pageId: 'p1', cx: 490, cy: 380, z: 1 })
  a.view.destroy()
})

test('ignores broken saved values', () => {
  for (const bad of ['{', '5', '{"pageId":"p1","cx":1,"cy":2,"z":0}', '{"pageId":"p1","cx":null,"cy":2,"z":1}']) {
    data.set(KEY, bad)
    const a = open()
    expect(a.camera.peek()).toEqual({ x: 0, y: 0, z: 1 })
    a.view.destroy()
  }
})
