# An infinite canvas for Svelte

A whiteboard component made for Svelte 5. Canvas state reads like any other rune-based state, and your own components can be shapes on the board.

## Install

```sh
npm install @inkspace/svelte @inkspace/core yjs y-protocols
```

It needs Svelte 5.7 or later. The package ships Svelte and TypeScript source, which your app compiles with SvelteKit or Vite and `@sveltejs/vite-plugin-svelte`.

## Mount a board

```svelte
<script lang="ts">
  import { Inkspace } from '@inkspace/svelte'
</script>

<div style="height: 100vh">
  <Inkspace
    options={{ user: { name: 'Ada' }, theme: 'system' }}
    onmount={({ editor }) => {
      editor.createShape({ type: 'sticky', x: 0, y: 0, text: 'Hello **Svelte**' })
    }}
  />
</div>
```

The canvas fills its parent, so give the parent a height. `options` takes everything [`createInkspace`](/docs/#options) does. Changing `theme` or `readOnly` updates the open board, and a new `sync.docId` opens another document.

## Read the canvas with runes

Children of `<Inkspace>` render over the canvas and can call `getEditor()`. `fromSignal()` wraps an editor signal in an object whose `current` is reactive in markup, `$derived` and `$effect`. It subscribes only while something is reading it.

```svelte
<!-- SelectionBadge.svelte -->
<script lang="ts">
  import { fromSignal, getEditor } from '@inkspace/svelte'

  const editor = getEditor()
  const selected = fromSignal(editor.selectedIds)
  const tool = fromSignal(editor.tool)
  const label = $derived(
    selected.current.length ? `${selected.current.length} selected` : `Tool: ${tool.current}`,
  )
</script>

<span class="badge">{label}</span>
```

```svelte
<Inkspace {options}>
  <SelectionBadge />
</Inkspace>
```

## Draw shapes with Svelte components

`defineSvelteShape` registers a component as a shape type:

```ts
import { defineSvelteShape } from '@inkspace/svelte'
import Ticket from './Ticket.svelte'

export const ticket = defineSvelteShape({ type: 'ticket', component: Ticket })
```

```svelte
<!-- Ticket.svelte -->
<script lang="ts">
  import type { SvelteShapeProps } from '@inkspace/svelte'

  let { shape, selected }: SvelteShapeProps = $props()
</script>

<article class:selected>
  <b>{shape.props.key}</b>
  <p>{shape.props.title}</p>
</article>
```

Pass it with `options={{ shapes: [ticket] }}`. When the shape changes, whether from this browser or someone else's, its props update in place and the component isn't mounted again.

## Use it in SvelteKit

Use the component in a `+page.svelte` like any other. The server renders an empty container and the canvas is created in the browser, so the route doesn't need `ssr = false`.

## Make it multiplayer

Set `sync: { url, docId }` in `options` to share edits, cursors and selections live. Changes merge through a Yjs CRDT, so offline work catches up when the connection returns. Sync with the [inkspace server](/docs/#the-server-configured-in-code) on Bun, the [Go package](/docs/go/), or [your own server](/docs/sync-protocol/).
