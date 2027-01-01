# An infinite canvas for Vue

A whiteboard component for Vue 3, with composables that turn canvas state into refs and shapes you can write as single-file components.

## Install

```sh
npm install @inkspace/vue @inkspace/core yjs y-protocols
```

It needs Vue 3.3 or later. It's a native Vue package: there is no React underneath and no wrapper around a React editor.

## Mount a board

```vue
<script setup lang="ts">
import { Inkspace } from '@inkspace/vue'
import type { InkspaceInstance } from '@inkspace/core'

const options = { user: { name: 'Ada' }, theme: 'system' }

function onMount({ editor }: InkspaceInstance) {
  editor.createShape({ type: 'sticky', x: 0, y: 0, text: 'Hello **Vue**' })
}
</script>

<template>
  <div style="height: 100vh">
    <Inkspace :options="options" @mount="onMount" />
  </div>
</template>
```

The canvas fills its parent, so give the parent a height. `options` takes everything [`createInkspace`](/docs/#options) does.

## Change options while the board is open

Pass a computed object. `theme` and `readOnly` apply to the open board, and a new `sync.docId` opens the other document. Other options are read when the board mounts.

```vue
<script setup lang="ts">
import { computed } from 'vue'
import { Inkspace } from '@inkspace/vue'

const props = defineProps<{ boardId: string; locked: boolean; dark: boolean }>()

const options = computed(() => ({
  sync: { url: '/sync', docId: props.boardId },
  readOnly: props.locked,
  theme: props.dark ? 'dark' : 'light',
}))
</script>

<template>
  <Inkspace :options="options" />
</template>
```

## Read the canvas with composables

Components in the default slot render over the canvas. There, `useEditor()` returns the editor and `useValue()` turns any editor signal into a read-only ref that works in templates, `computed` and `watch`.

```vue
<!-- SelectionBadge.vue -->
<script setup lang="ts">
import { computed } from 'vue'
import { useEditor, useValue } from '@inkspace/vue'

const editor = useEditor()
const selected = useValue(editor.selectedIds)
const tool = useValue(editor.tool)
const label = computed(() =>
  selected.value.length ? `${selected.value.length} selected` : `Tool: ${tool.value}`,
)
</script>

<template>
  <span class="badge">{{ label }}</span>
</template>
```

```vue
<Inkspace :options="options">
  <SelectionBadge />
</Inkspace>
```

## Draw shapes with Vue components

`defineVueShape` registers a component as a shape type. The component receives `shape`, `editor`, `selected` and `zoom` as props. Inkspace takes care of moving, resizing, arrows and sync.

```ts
import { defineVueShape } from '@inkspace/vue'
import TicketCard from './TicketCard.vue'

const ticket = defineVueShape({ type: 'ticket', component: TicketCard })

export const options = { shapes: [ticket] }
```

Shape components render outside your app's component tree, so `provide`, plugins and globally registered components don't reach them. Import what they use directly.

## Use it in Nuxt

The component is safe to render on the server. It outputs an empty container there and creates the canvas in `onMounted`, so you can use it in a page without `<ClientOnly>`.

## Make it multiplayer

Set `sync: { url, docId }` and people on the same document see each other's edits, cursors and selections live. Edits merge through a Yjs CRDT, including those made offline. The other end can be the [inkspace server](/docs/#the-server-configured-in-code) on Bun, the [Go package](/docs/go/), or a [server you write yourself](/docs/sync-protocol/).
