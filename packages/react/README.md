# @inkspace/react

React bindings for [inkspace](https://www.npmjs.com/package/@inkspace/core), an infinite
canvas for sketches, diagrams and markdown docs that people and AI agents edit together.

```sh
npm install @inkspace/react @inkspace/core yjs y-protocols
```

```tsx
import { Inkspace, useEditor, useValue } from '@inkspace/react'

function SelectionCount() {
  const editor = useEditor()
  const ids = useValue(editor.selectedIds)
  return <span>{ids.length} selected</span>
}

export const Board = () => (
  <Inkspace sync={{ url: '/sync', docId: 'roadmap' }} style={{ height: '100vh' }}>
    <SelectionCount />
  </Inkspace>
)
```

- `<Inkspace>` takes every `createInkspace` option as a prop, plus `onMount`.
- `useEditor()` and `useInkspace()` give children the editor; `useValue(signal)` re-renders when a signal changes.
- `defineReactShape` renders your own shape types as React components.

Requires React 18 or later. MIT licensed.

The [SDK guide](https://github.com/codingcoffee/inkspace/blob/main/docs/sdk.md) covers every option, the editor API, events, comments, custom shapes and AI. Source and issues: [github.com/codingcoffee/inkspace](https://github.com/codingcoffee/inkspace).
