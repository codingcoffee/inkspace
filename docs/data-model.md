# Data model

An inkspace document is a list of flat, readable JSON records kept in a
[Yjs](https://yjs.dev) CRDT. The same records show up in four places:

| Where | Shape | Used by |
| --- | --- | --- |
| In the browser | `Y.Doc` → `InkspaceStore` (`editor.store`) | the editor, adapters |
| Over the wire | Yjs updates on `/sync/:docId` | live collaboration |
| In the database | update log + snapshot, plus readable `inkspace_*` tables | SQL, backups |
| For agents | JSON ops in, text/JSON/Markdown/Mermaid out | REST, MCP, the AI panel |

Every write, whether from a person, the REST API, MCP or the AI panel, goes through the
CRDT. That is why people and agents can edit the same board at once and always
converge.

## Records

### Shape

```ts
interface ShapeRecord {
  id: string            // "shape:…"
  type: string          // see the table below
  pageId: string        // "page:…"
  parentId: string | null // a frame or group that contains it
  index: string         // fractional z-order key; higher draws on top
  x: number; y: number  // page units, y grows down
  w: number; h: number
  rotation: number      // radians, clockwise
  locked: boolean
  text: string          // markdown: labels, sticky notes, doc cards, arrow labels
  props: {...}          // per-type style, see below
  meta: Record<string, unknown> // free-form, for hosts and agents
}
```

`text` is always **markdown**, specifically GitHub Flavored Markdown: CommonMark plus
tables, task lists, strikethrough and extended autolinks, with GitHub's footnotes and
alerts (`> [!NOTE]`). Marked text is `<mark>…</mark>`, which GitHub renders too. Doc cards and stickies follow
GitHub's `.md` file rules, so a single newline joins lines: leave a blank line for a new
paragraph, or end a line with two spaces or a backslash to break it. Labels, text shapes and
comments keep every line break, as GitHub comments do. Raw HTML is filtered through an allowlist
like GitHub's (`<details>`, `<kbd>`, `<sub>`, … stay; scripts, styles, event handlers and
unsafe URLs go).

In the CRDT it is a `Y.Text`, so two people typing in the same doc card merge character
by character. Everywhere else it is a plain string.

Agents mark what they create with `meta.source`, for example
`{ "agent": "Claude", "prompt": "…" }`, so a UI can show where content came from.

### Built-in shape types

| type | What it is | Main props |
| --- | --- | --- |
| `rect` `ellipse` `diamond` `triangle` `hexagon` `cylinder` | Geometric shape with a label | `color fill dash size font align valign style` |
| `text` | Free text | `color size font align autoSize` |
| `sticky` | Sticky note | `color size font align` |
| `doc` | Markdown document card (headings, lists, checklists, code, tables) | `color font` |
| `arrow` | Connector; either end can be bound to a shape | `start end route bend startHead endHead color dash size font style` |
| `draw` | Freehand stroke or highlighter | `points color size dash fill closed highlighter` |
| `frame` | Named area that contains shapes; frames are slides in presentation mode | `name color` |
| `node` | Infrastructure node with an icon | `icon color fill size font style` |
| `image` | Image (URL or data URL) | `src alt` |
| `embed` | Sandboxed iframe | `url` |
| `group` | Group of shapes | none |

Style values:

- `color`: `black grey blue violet red orange yellow green teal pink white`
- `fill`: `none semi solid pattern`
- `dash`: `solid dashed dotted`
- `size`: `s m l xl`
- `font`: `sans serif mono hand` (default `hand`)
- `style`: `clean sketch` (sketch is a hand-drawn look)
- `route`: `straight curve elbow`
- arrowheads: `none arrow triangle dot diamond bar`
- node icons: `server database queue cloud user function bucket globe lock cache container api mobile browser cpu key mail search gear chart`

An arrow end is either a point or bound to a shape:

```jsonc
{ "x": 100, "y": 40 }                                   // a free point
{ "shapeId": "shape:api" }                              // aims at the centre, clipped to the outline
{ "shapeId": "shape:api", "anchor": { "x": 1, "y": 0.5 } } // a fixed point (0..1)
```

With an anchor on the outline, the arrow ends exactly there. With one further inside, it
aims at that point and is clipped to the outline. Add `"exact": true` to end at the anchor
itself, inside the shape.

`points` lists waypoints between the ends, as page points in order: `[{ "x": 40, "y": 10 }]`.
The `curve` route passes smoothly through them, `straight` joins them with straight legs,
and `elbow` with right-angled ones.

On the canvas, drag to draw an arrow with one leg. Or click to start it, click again for each
waypoint, and double-click to finish (Enter, Escape and clicking the last point again work
too). Drag a waypoint of a selected arrow to move it, or the middle of a leg to add one. A
waypoint dragged back in line with its neighbours is removed.

An end attaches where it is dropped: near a shape's edge it sticks to that spot, and inside
a doc, image or embed it stays right there. Other shapes are pointed at from outside. Hold
Alt to end an arrow inside any shape, or Ctrl/⌘ to leave it unattached.

Bound arrows follow their shapes when they move.

### Page

```ts
interface PageRecord { id: string; name: string; index: string }
```

### Comment thread

```ts
interface CommentThread {
  id: string
  anchor:
    | { kind: 'point'; pageId: string; x: number; y: number }
    | { kind: 'shape'; shapeId: string; dx: number; dy: number } // follows the shape
    | { kind: 'region'; pageId: string; x: number; y: number; w: number; h: number }
  resolved: boolean
  createdAt: number
  messages: { id; authorId; authorName; body /* markdown */; createdAt; editedAt }[]
}
```

Comments are kept outside the undo history. Undoing a drawing never deletes
someone's comment.

### Validation and JSON Schema

`packages/core/src/model/schema.ts` is the single source of truth. It also produces the
JSON Schema that REST, MCP and the AI panel validate against. You can fetch it from a
running server at `GET /api/schema`, or import `opsSchema` from `@inkspace/core`.

## Storage

`@inkspace/server` stores documents through a `StorageAdapter`. Two adapters are included:

- `SqliteStorage` (`bun:sqlite`) is the default, using the file `data/inkspace.db`.
- `PostgresStorage` (`Bun.sql`) is used when `INKSPACE_DB_URL=postgres://…`.

Both create the same tables, and every statement is parameterized.

| Table | Contents |
| --- | --- |
| `inkspace_documents` | id, name, timestamps |
| `inkspace_updates` | append-only log of Yjs updates |
| `inkspace_snapshots` | compacted document state; the log is folded into it every 200 updates |
| `inkspace_pages` | one row per page (projection) |
| `inkspace_shapes` | one row per shape: `type, page_id, parent_id, x, y, w, h, text, props, meta` (projection) |
| `inkspace_comments` | one row per thread with its messages (projection) |

The update log and snapshot are the source of truth. The `pages`, `shapes` and `comments`
tables are **projections**: the server rewrites them after changes (debounced), so they
are always plain rows you can query:

```sql
select type, text
from inkspace_shapes
where doc_id = 'roadmap' and text ilike '%postgres%';
```

Read the projections freely, but don't write to them. Changes go through the REST API,
MCP or a sync connection, so that connected clients see them.

## Undo

Each client's undo history covers only its own edits. Undo never reverts another
person's or an agent's change. Agent runs in the AI panel are grouped into one undo step.
