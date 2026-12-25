# @inkspace/element

[inkspace](https://www.npmjs.com/package/@inkspace/core) as a framework-free custom
element, `<inkspace-canvas>`: an infinite canvas for sketches, diagrams and markdown docs
that people and AI agents edit together.

With a bundler:

```sh
npm install @inkspace/element
```

```ts
import { defineInkspaceElement } from '@inkspace/element'
defineInkspaceElement() // registers <inkspace-canvas>
```

Without a build step, the single-file bundle registers the element and exposes
`window.Inkspace`:

```html
<script src="https://unpkg.com/@inkspace/element"></script>
<inkspace-canvas server="/sync" doc="roadmap" user-name="Ada" theme="system"
  style="display: block; height: 100vh"></inkspace-canvas>
```

Attributes cover the common settings; for everything else, set the element's `options`
property from JavaScript before it connects. MIT licensed.
