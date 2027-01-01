# An infinite canvas for React

Add a whiteboard to your React app with one component. Your own components can read the canvas through hooks and be drawn on it as shapes.

## Install

```sh
npm install @inkspace/react @inkspace/core yjs y-protocols
```

It works with React 18 and later. Yjs is a peer dependency, so an app that already uses it keeps a single copy.

## Mount a board

```tsx
import { Inkspace } from '@inkspace/react'

export function Board() {
  return (
    <div style={{ height: '100vh' }}>
      <Inkspace user={{ name: 'Ada' }} theme="system" />
    </div>
  )
}
```

That gives you the whole editor: toolbar, shapes, arrows, freehand, sticky notes, markdown docs, comments, import and export. The canvas fills its parent, so give the parent a height.

Every [`createInkspace` option](/docs/#options) is a prop. Changes to `theme` and `readOnly` apply to the open board, a new `sync.docId` opens another document, and other options are read once, when the board mounts.

## Read the canvas with hooks

Children of `<Inkspace>` render over the canvas. `useEditor()` gives them the editor, and `useValue()` subscribes to one piece of its state, so a component re-renders only when that value changes.

```tsx
import { Inkspace, useEditor, useValue } from '@inkspace/react'

function SelectionBar() {
  const editor = useEditor()
  const ids = useValue(editor.selectedIds)
  if (ids.length === 0) return null
  return (
    <div style={{ position: 'absolute', top: 72, right: 16, zIndex: 10 }}>
      {ids.length} selected
      <button onClick={() => editor.deleteShapes(ids)}>Delete</button>
    </div>
  )
}

export const Board = () => (
  <Inkspace>
    <SelectionBar />
  </Inkspace>
)
```

Panning, zooming and dragging don't go through React. The canvas is plain DOM and SVG, and your tree only hears about the signals it asked for.

## Draw shapes with React components

`defineReactShape` turns a component into a shape type. Inkspace handles position, selection, resizing, arrows and sync. Your component draws the inside.

```tsx
import { Inkspace, defineReactShape } from '@inkspace/react'

const ticket = defineReactShape({
  type: 'ticket',
  component: ({ shape, selected }) => (
    <article className={selected ? 'ticket is-selected' : 'ticket'}>
      <b>{String(shape.props.key ?? '')}</b>
      <p>{String(shape.props.title ?? '')}</p>
    </article>
  ),
})

export const Board = () => (
  <Inkspace
    shapes={[ticket]}
    onMount={({ editor }) => {
      editor.createShape({
        type: 'ticket', x: 0, y: 0, w: 220, h: 90,
        props: { key: 'APP-42', title: 'Offline mode' },
      })
    }}
  />
)
```

Each shape has its own React root, so context from your app doesn't reach it. Pass what it needs through the shape's props, or read it from a store.

## Use it in Next.js

Put the board in a client component. On the server it renders an empty container, and the canvas mounts in the browser. You don't need to turn server rendering off with `ssr: false`.

```tsx
'use client'

import { Inkspace } from '@inkspace/react'

export default function Board({ id }: { id: string }) {
  return (
    <div style={{ height: '100dvh' }}>
      <Inkspace sync={{ url: 'wss://sync.example.com/sync', docId: id }} />
    </div>
  )
}
```

## Make it multiplayer

Add `sync={{ url, docId }}` and everyone on the same document sees each other's edits, cursors and selections. Edits merge through a Yjs CRDT, so someone who loses their connection can keep drawing and catch up later. Run the [inkspace server](/docs/#the-server-configured-in-code) on Bun, the [Go package](/docs/go/) inside a Go backend, or [your own server](/docs/sync-protocol/).
