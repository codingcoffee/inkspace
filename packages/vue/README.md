# @inkspace/vue

Vue 3 bindings for [inkspace](https://www.npmjs.com/package/@inkspace/core), an infinite
canvas for sketches, diagrams and markdown docs that people and AI agents edit together.

```sh
npm install @inkspace/vue @inkspace/core yjs y-protocols
```

```vue
<script setup lang="ts">
import { Inkspace } from '@inkspace/vue'
const options = { sync: { url: '/sync', docId: 'roadmap' } }
</script>

<template>
  <Inkspace :options="options" style="height: 100vh" @mount="(n) => console.log(n.editor)" />
</template>
```

- `useEditor()` and `useInkspace()` give child components the editor; `useValue(signal)` turns a signal into a ref.
- `defineVueShape` renders your own shape types as Vue components.

Requires Vue 3.3 or later. MIT licensed.

The [SDK guide](https://github.com/codingcoffee/inkspace/blob/main/docs/sdk.md) covers every option, the editor API, events, comments, custom shapes and AI. Source and issues: [github.com/codingcoffee/inkspace](https://github.com/codingcoffee/inkspace).
