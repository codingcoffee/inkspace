# A whiteboard web component

Put an infinite canvas on any page with one HTML tag. It suits server-rendered apps, static sites, and frameworks that don't have their own inkspace package.

## With a script tag

The single-file bundle registers `<inkspace-canvas>`. There is nothing to compile.

```html
<script src="https://unpkg.com/@inkspace/element"></script>

<inkspace-canvas
  user-name="Ada"
  theme="system"
  style="height: 100vh"
></inkspace-canvas>
```

In production, pin a version in the URL or serve the file from your own domain. The bundle also exposes the whole core API as `window.Inkspace`. It leaves out syntax highlighting in code blocks, which the npm packages load on demand.

## With a bundler

```sh
npm install @inkspace/element @inkspace/core yjs y-protocols
```

```ts
import '@inkspace/element' // registers <inkspace-canvas>
```

Import it only in the browser, because custom elements don't exist on the server. In an app with server rendering, use a dynamic `import()` in code that runs after the page loads.

## Attributes

| Attribute | What it does |
| --- | --- |
| `server`, `doc` | The sync server's URL and the document to open. Set both for live collaboration. |
| `user-name`, `user-color` | How this person appears to others. |
| `theme` | `light`, `dark`, `paper`, `midnight` or `system`. |
| `readonly` | View only. |
| `grid` | `false` hides the dotted grid. |
| `ui` | `false` shows a bare canvas with no toolbar or menus. |
| `ai` | `server` turns on the AI panel through your inkspace server. `mock` tries it without a model. |

Changes to `theme`, `readonly` and `grid` apply to the open board. Changing any of the others mounts the board again.

## Control it from JavaScript

The element fires `inkspace-ready` when the board has mounted and `inkspace-change` on every edit. Its `editor` property is the full [editor API](/docs/#driving-the-canvas-from-code).

```html
<div id="host" style="height: 100vh"></div>

<script>
  const board = document.createElement('inkspace-canvas')
  board.options = { tools: ['draw', 'sticky', 'arrow'], pages: false }
  board.addEventListener('inkspace-ready', () => {
    board.editor.createShape({ type: 'sticky', x: 0, y: 0, text: 'Hello' })
  })
  document.getElementById('host').append(board)
</script>
```

Set `options` before the element joins the page. It accepts [everything `createInkspace` does](/docs/#options), including custom shapes.

## In other frameworks

Anything that renders HTML can render the tag: Angular, Solid, Lit, or templates from Rails, Django, Laravel and Go. In Angular, add `CUSTOM_ELEMENTS_SCHEMA` to the component that uses it. For [React](/react/), [Vue](/vue/) and [Svelte](/svelte/), the dedicated packages add reactive state and let you write shapes as components.
