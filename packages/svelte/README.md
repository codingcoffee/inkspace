# @inkspace/svelte

Svelte 5 bindings for [inkspace](https://www.npmjs.com/package/@inkspace/core), an infinite
canvas for sketches, diagrams and markdown docs that people and AI agents edit together.

```sh
npm install @inkspace/svelte @inkspace/core yjs y-protocols
```

```svelte
<script lang="ts">
  import { Inkspace } from '@inkspace/svelte'
</script>

<div style="height: 100vh">
  <Inkspace options={{ sync: { url: '/sync', docId: 'roadmap' } }} />
</div>
```

- `getEditor()` gives child components the editor; `fromSignal(signal)` turns a signal into reactive state.
- `defineSvelteShape` renders your own shape types as Svelte components.

The package ships Svelte and TypeScript source, compiled by your app's Svelte tooling
(Vite with `@sveltejs/vite-plugin-svelte`, or SvelteKit). Requires Svelte 5.7 or later.
MIT licensed.

The [SDK guide](https://github.com/codingcoffee/inkspace/blob/main/docs/sdk.md) covers every option, the editor API, events, comments, custom shapes and AI. Source and issues: [github.com/codingcoffee/inkspace](https://github.com/codingcoffee/inkspace).
