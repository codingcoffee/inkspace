# @inkspace/core

An infinite canvas you embed in your own web app. People sketch, draw diagrams and write
markdown docs on it together, leave comments on parts of the board, and AI agents edit the
same board with plain JSON operations. Live multiplayer runs on Yjs.

This is the framework-free engine and UI. For React, Vue, Svelte or a web component, use
`@inkspace/react`, `@inkspace/vue`, `@inkspace/svelte` or `@inkspace/element`.

```sh
npm install @inkspace/core yjs y-protocols
```

```ts
import { createInkspace } from '@inkspace/core'

const inkspace = createInkspace(document.getElementById('board')!, {
  user: { name: 'Ada' },
  sync: { url: '/sync', docId: 'roadmap' }, // leave out for a local-only board
  tools: ['draw', 'sticky', 'arrow'],       // optional: the tools people can use
})

inkspace.editor.createShape({ type: 'sticky', x: 0, y: 0, text: 'Hello **world**' })
```

The board needs a sized container (for example `height: 100vh`). Styles are injected
automatically; `@inkspace/core/style.css` is there if you'd rather load a stylesheet.

## Entry points

| Import | What it is |
| --- | --- |
| `@inkspace/core` | `createInkspace`, the `Editor`, shapes, tools, UI, AI panel |
| `@inkspace/core/model` | The document model and ops API, without the DOM: safe on servers and in agent tooling |
| `@inkspace/core/sync` | The Yjs WebSocket provider used for live collaboration |
| `@inkspace/core/ai` | The AI tool definitions and system prompt, to drive the canvas from your own chat |

Live collaboration, storage and the AI proxy come from `@inkspace/server`.

MIT licensed.

The [SDK guide](https://github.com/codingcoffee/inkspace/blob/main/docs/sdk.md) covers every option, the editor API, events, comments, custom shapes and AI. Source and issues: [github.com/codingcoffee/inkspace](https://github.com/codingcoffee/inkspace).
