import { expect, mock, test } from 'bun:test'

// Count how often the board is built, without a browser.
let created = 0
const fakeInstance = () => ({
  destroy() {},
  editor: { setTheme() {}, readOnly: { set() {} } },
})
mock.module('@inkspace/core', () => ({
  createInkspace: () => {
    created++
    return fakeInstance()
  },
  defineShape: (s: unknown) => s,
}))

const { createRenderer, h, nextTick, shallowRef } = await import('vue')
const { Inkspace } = await import('../src/index')

// A renderer whose "DOM" is plain objects: enough to mount the component.
type FakeNode = { tag: string; children: FakeNode[]; parent: FakeNode | null }
const node = (tag: string): FakeNode => ({ tag, children: [], parent: null })
const { createApp } = createRenderer<FakeNode, FakeNode>({
  createElement: node,
  createText: () => node('#text'),
  createComment: () => node('#comment'),
  setText() {},
  setElementText() {},
  patchProp() {},
  insert(child, parent) {
    child.parent = parent
    parent.children.push(child)
  },
  remove(child) {
    child.parent?.children.splice(child.parent.children.indexOf(child), 1)
  },
  parentNode: (n) => n.parent,
  nextSibling: (n) => (n.parent ? n.parent.children[n.parent.children.indexOf(n) + 1] ?? null : null),
})

test('replacing the options object rebuilds the board only when the document changes', async () => {
  const options = shallowRef<Record<string, unknown>>({ sync: { url: 'wss://x/sync', docId: 'a' }, theme: 'light' })
  createApp({ render: () => h(Inkspace, { options: options.value }) }).mount(node('root'))
  await nextTick()
  expect(created).toBe(1)

  // A new object with the same document, as a parent re-render produces.
  options.value = { sync: { url: 'wss://x/sync', docId: 'a' }, theme: 'dark' }
  await nextTick()
  options.value = { sync: { url: 'wss://x/sync', docId: 'a' }, theme: 'dark', readOnly: true }
  await nextTick()
  expect(created).toBe(1)

  options.value = { sync: { url: 'wss://x/sync', docId: 'b' } }
  await nextTick()
  expect(created).toBe(2)
})
