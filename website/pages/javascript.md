# A JavaScript whiteboard library

Mount an infinite canvas with one function call and control all of it from code. It's plain DOM and SVG, and it doesn't bring a framework with it.

## Install

```sh
npm install @inkspace/core yjs y-protocols
```

Prefer a script tag? The [web component](/web-component/) comes as a single file with no build step.

## Mount a board

```html
<div id="board" style="height: 100vh"></div>
```

```ts
import { createInkspace } from '@inkspace/core'

const inkspace = createInkspace(document.getElementById('board')!, {
  user: { name: 'Ada' },
  theme: 'system',
})

// Later, to unmount and disconnect:
// inkspace.destroy()
```

`createInkspace` adds its own styles and fills the container, which needs a height. The [options](/docs/#options) choose the tools, turn off parts of the UI, or leave only a bare canvas with `ui: false`.

## Draw from code

The editor can do everything the toolbar can:

```ts
const { editor } = inkspace

const note = editor.createShape({ type: 'sticky', x: 0, y: 0, text: 'Hello **world**' })
editor.updateShape(note.id, { props: { color: 'blue' } })
editor.zoomToFit()
```

For a diagram, send a batch of operations. They apply all together or not at all, and a `layout` step means you don't have to work out coordinates:

```ts
editor.agent.apply([
  { op: 'create', shape: { id: '$api', type: 'rect', text: 'API' } },
  { op: 'create', shape: { id: '$db', type: 'rect', text: 'Postgres' } },
  { op: 'connect', from: '$api', to: '$db', label: 'reads' },
  { op: 'layout', ids: ['$api', '$db'], algorithm: 'layered', direction: 'LR' },
])
```

AI agents use [the same operations](/docs/agents/) over MCP and REST.

## React to changes

Listen to events, or watch a signal:

```ts
import { effect } from '@inkspace/core'

editor.on('selection-change', (ids) => console.log(ids))

const stop = effect(() => {
  document.title = `Tool: ${editor.tool.get()}`
})
```

## Export and import

```ts
const svg = await editor.exportSvg()
const png = await editor.exportPng({ scale: 2 })
const markdown = editor.agent.markdown()

editor.agent.importMermaid('graph LR; A[Browser] --> B[API] --> C[Database]')
```

## Add your own shapes

A shape type is an object that builds its DOM and updates it:

```ts
import { createInkspace, defineShape } from '@inkspace/core'

const ticket = defineShape({
  type: 'ticket',
  mount(el) {
    el.innerHTML = '<div class="ticket"><b></b></div>'
  },
  update(el, shape) {
    el.querySelector('b')!.textContent = String(shape.props.title ?? '')
  },
})

createInkspace(document.getElementById('board')!, { shapes: [ticket] })
```

Shape data can come from other people on the board, so write it with `textContent`, not `innerHTML`.

## Make it multiplayer

Add `sync: { url, docId }` to share edits, cursors and selections live over a Yjs CRDT. Use the [inkspace server](/docs/#the-server-configured-in-code) on Bun, the [Go package](/docs/go/), or [your own server](/docs/sync-protocol/).
