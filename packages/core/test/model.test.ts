import { describe, expect, test } from 'bun:test'
import * as Y from 'yjs'
import { applyOps, compareIndex, isValidIndex, exportMarkdown, exportMermaid, importMermaid, indexBetween, indicesBetween, InkspaceStore, parseMermaid, routeArrow, toAgentContext, validate } from '../src/model'

describe('fractional index', () => {
  test('between, before, after', () => {
    const a = indexBetween(null, null)
    const b = indexBetween(a, null)
    const c = indexBetween(null, a)
    expect(c < a && a < b).toBe(true)
    const m = indexBetween(a, b)
    expect(a < m && m < b).toBe(true)
  })
  test('many inserts at the same spot stay ordered', () => {
    let lo = indexBetween(null, null)
    const hi = indexBetween(lo, null)
    for (let i = 0; i < 200; i++) {
      const k = indexBetween(lo, hi)
      expect(lo < k && k < hi).toBe(true)
      lo = k
    }
  })
  test('appending stays ordered and short-ish', () => {
    let k: string | null = null
    const keys: string[] = []
    for (let i = 0; i < 1000; i++) keys.push((k = indexBetween(k, null)))
    expect([...keys].sort(compareIndex)).toEqual(keys)
    expect(keys.at(-1)!.length).toBeLessThan(40)
  })
  test('indicesBetween spreads n keys', () => {
    const keys = indicesBetween('a0', 'a1', 10)
    expect(keys.length).toBe(10)
    expect([...keys].sort()).toEqual(keys)
    expect(keys.every((k) => k > 'a0' && k < 'a1' && isValidIndex(k))).toBe(true)
  })
  test('prepending and crossing integer boundaries', () => {
    let k: string | null = null
    const keys: string[] = []
    for (let i = 0; i < 500; i++) keys.unshift((k = indexBetween(null, k)))
    expect([...keys].sort(compareIndex)).toEqual(keys)
    expect(keys.every(isValidIndex)).toBe(true)
    expect(indexBetween('az', 'b00') > 'az').toBe(true)
  })
})

describe('store', () => {
  test('create / update / delete with cached plain records', () => {
    const store = new InkspaceStore()
    store.ensureDefaultPage()
    const s = store.createShape({ type: 'rect', x: 10, y: 20, text: 'Hello' })
    expect(store.getShape(s.id)?.text).toBe('Hello')
    store.updateShape(s.id, { x: 50, props: { color: 'blue' }, text: 'Hello world' })
    const after = store.getShape(s.id)!
    expect(after.x).toBe(50)
    expect(after.props.color).toBe('blue')
    expect(after.props.fill).toBe('none')
    expect(after.text).toBe('Hello world')
    store.deleteShapes([s.id])
    expect(store.getShape(s.id)).toBeUndefined()
  })

  test('change events carry origin and are merged per transaction', () => {
    const store = new InkspaceStore()
    const events: any[] = []
    store.on('change', (c) => events.push(c))
    store.transact(() => {
      store.createShape({ type: 'rect' })
      store.createShape({ type: 'ellipse' })
    }, 'me')
    expect(events.length).toBe(1)
    expect(events[0].added.size).toBe(2)
    expect(events[0].origin).toBe('me')
  })

  test('concurrent text edits merge', () => {
    const a = new InkspaceStore()
    const s = a.createShape({ type: 'doc', text: 'Hello' })
    const b = new InkspaceStore(new Y.Doc())
    Y.applyUpdate(b.ydoc, Y.encodeStateAsUpdate(a.ydoc))
    a.setText(s.id, 'Hello world')
    b.setText(s.id, '# Hello')
    Y.applyUpdate(b.ydoc, Y.encodeStateAsUpdate(a.ydoc))
    Y.applyUpdate(a.ydoc, Y.encodeStateAsUpdate(b.ydoc))
    expect(a.getShape(s.id)!.text).toBe('# Hello world')
    expect(b.getShape(s.id)!.text).toBe('# Hello world')
  })

  test('a value changed in place after it was written still syncs when written again', () => {
    // The pen tool keeps pushing to the array it created the stroke with. A stroke
    // drawn down and to the right never re-bases its points, so the update carries
    // the same numbers as that array.
    // Peers and the server only ever see the incremental updates.
    const a = new InkspaceStore()
    const b = new InkspaceStore(new Y.Doc())
    a.ydoc.on('update', (u: Uint8Array) => Y.applyUpdate(b.ydoc, u))
    const points = [0, 0, 0.5]
    const s = a.createShape({ type: 'draw', props: { points } })
    points.push(40, 30, 0.5, 80, 60, 0.5)
    a.updateShape(s.id, { w: 80, h: 60, props: { points: [...points] } })
    expect(b.getShape(s.id)!.props.points).toEqual([0, 0, 0.5, 40, 30, 0.5, 80, 60, 0.5])
  })

  test('concurrent prop edits on different keys both survive', () => {
    const a = new InkspaceStore()
    const s = a.createShape({ type: 'rect' })
    const b = new InkspaceStore(new Y.Doc())
    Y.applyUpdate(b.ydoc, Y.encodeStateAsUpdate(a.ydoc))
    a.updateShape(s.id, { props: { color: 'red' } })
    b.updateShape(s.id, { x: 300 })
    Y.applyUpdate(b.ydoc, Y.encodeStateAsUpdate(a.ydoc))
    Y.applyUpdate(a.ydoc, Y.encodeStateAsUpdate(b.ydoc))
    for (const st of [a, b]) {
      expect(st.getShape(s.id)!.props.color).toBe('red')
      expect(st.getShape(s.id)!.x).toBe(300)
    }
  })

  test('deleting a bound shape frees arrows and deletes children', () => {
    const store = new InkspaceStore()
    store.ensureDefaultPage()
    const res = applyOps(store, [
      { op: 'create', shape: { id: '$frame', type: 'frame', x: 0, y: 0 } },
      { op: 'create', shape: { id: '$a', type: 'rect', x: 10, y: 10, parentId: '$frame' } },
      { op: 'create', shape: { id: '$b', type: 'rect', x: 400, y: 10 } },
      { op: 'connect', from: '$a', to: '$b', id: '$arrow' },
    ])
    expect(res.ok).toBe(true)
    store.deleteShapes([res.ids.$frame!])
    expect(store.getShape(res.ids.$a!)).toBeUndefined()
    const arrow = store.getShape(res.ids.$arrow!)!
    expect('shapeId' in arrow.props.start).toBe(false)
    expect(arrow.props.end.shapeId).toBe(res.ids.$b)
  })

  test('snapshot round trip', () => {
    const a = new InkspaceStore()
    applyOps(a, [
      { op: 'create', shape: { id: '$x', type: 'sticky', text: 'note' } },
      { op: 'comment', anchor: { kind: 'shape', shapeId: '$x', dx: 0, dy: 0 }, body: 'hi' },
    ])
    const b = new InkspaceStore()
    b.loadSnapshot(a.toJSON())
    expect(b.toJSON()).toEqual(a.toJSON())
  })
})

describe('ops', () => {
  test('rejects invalid ops atomically', () => {
    const store = new InkspaceStore()
    const res = applyOps(store, [
      { op: 'create', shape: { type: 'rect' } },
      { op: 'create', shape: { type: 'rect', props: { color: 'chartreuse' } } } as any,
    ])
    expect(res.ok).toBe(false)
    expect(res.errors[0]!.path).toBe('/shape/props/color')
    expect(store.allShapes().length).toBe(0)
  })
  test('unknown references are reported', () => {
    const store = new InkspaceStore()
    const res = applyOps(store, [{ op: 'connect', from: 'shape:nope', to: '$x' }])
    expect(res.ok).toBe(false)
    expect(res.errors.length).toBe(2)
  })
  test('build a small architecture and lay it out', () => {
    const store = new InkspaceStore()
    const res = applyOps(store, [
      { op: 'create', shape: { id: '$web', type: 'node', text: 'Web', props: { icon: 'browser' } } },
      { op: 'create', shape: { id: '$api', type: 'rect', text: 'API gateway' } },
      { op: 'create', shape: { id: '$db', type: 'cylinder', text: 'Postgres' } },
      { op: 'create', shape: { id: '$q', type: 'node', text: 'Queue', props: { icon: 'queue' } } },
      { op: 'connect', from: '$web', to: '$api', label: 'HTTPS' },
      { op: 'connect', from: '$api', to: '$db' },
      { op: 'connect', from: '$api', to: '$q' },
      { op: 'layout', algorithm: 'layered', direction: 'TB' },
    ], { origin: 'agent:test' })
    expect(res.ok).toBe(true)
    const web = store.getShape(res.ids.$web!)!
    const api = store.getShape(res.ids.$api!)!
    const db = store.getShape(res.ids.$db!)!
    expect(api.y).toBeGreaterThan(web.y + web.h)
    expect(db.y).toBeGreaterThan(api.y + api.h)
    // No overlaps among siblings in the same rank.
    const q = store.getShape(res.ids.$q!)!
    expect(q.x >= db.x + db.w || db.x >= q.x + q.w).toBe(true)
    const ctx = toAgentContext(store)
    expect(ctx).toContain('"API gateway"')
    expect(ctx).toContain('→')
  })
  test('arrow routes clip to target outlines', () => {
    const store = new InkspaceStore()
    const res = applyOps(store, [
      { op: 'create', shape: { id: '$a', type: 'rect', x: 0, y: 0, w: 100, h: 100 } },
      { op: 'create', shape: { id: '$b', type: 'rect', x: 300, y: 0, w: 100, h: 100 } },
      { op: 'connect', from: '$a', to: '$b', id: '$c' },
    ])
    const route = routeArrow(store.getShape(res.ids.$c!)!, store)
    expect(route.start.x).toBeCloseTo(106, 0)
    expect(route.end.x).toBeCloseTo(294, 0)
    expect(route.start.y).toBeCloseTo(50, 0)
  })
})

describe('mermaid', () => {
  const src = `flowchart LR
    %% comment
    user((User)) -->|HTTPS| lb[Load balancer]
    lb --> a[API 1] & b[API 2]
    subgraph data [Data tier]
      db[(Postgres)]
      cache{{Redis}}
    end
    a -.-> db
    b == writes ==> db
    a --- cache`
  test('mermaid edge labels parse in linear time', () => {
    // `A -- <spaces>x` once took cubic time in a regular expression.
    const t = performance.now()
    // (2,000 spaces took 1.5s in Bun and more in goja; 20,000 never finished.)
    parseMermaid('flowchart LR\nA -- ' + ' '.repeat(3_000) + 'x')
    expect(performance.now() - t).toBeLessThan(500)
    const g = parseMermaid('flowchart LR\nA --  two words  --> B\nC -- x --- D')
    expect(g.edges.map((e) => e.label)).toEqual(['two words', 'x'])
  })

  test('parse', () => {
    const g = parseMermaid(src)
    expect(g.direction).toBe('LR')
    expect(g.nodes.get('user')!.type).toBe('ellipse')
    expect(g.nodes.get('db')!.type).toBe('cylinder')
    expect(g.nodes.get('cache')!.type).toBe('hexagon')
    expect(g.edges.length).toBe(6)
    expect(g.edges.find((e) => e.from === 'b')!.label).toBe('writes')
    expect(g.edges.find((e) => e.from === 'b')!.thick).toBe(true)
    expect(g.edges.find((e) => e.from === 'a' && e.to === 'db')!.dashed).toBe(true)
    expect(g.edges.find((e) => e.to === 'cache')!.head).toBe('none')
    expect(g.subgraphs[0]!.nodes.sort()).toEqual(['cache', 'db'])
  })
  test('import → export round trip', () => {
    const store = new InkspaceStore()
    importMermaid(store, src)
    const pageId = store.getPages()[0]!.id
    const frames = store.getPageShapes(pageId).filter((s) => s.type === 'frame')
    expect(frames.length).toBe(1)
    const out = exportMermaid(store, pageId, 'LR')
    const again = parseMermaid(out)
    expect(again.nodes.size).toBe(6)
    expect(again.edges.length).toBe(6)
    expect(again.subgraphs.length).toBe(1)
  })
})

describe('validator', () => {
  test('anyOf picks the closest error', () => {
    const errors = validate({ kind: 'point', x: 'a', y: 1 }, { anyOf: [{ type: 'object', properties: { kind: { const: 'point' }, x: { type: 'number' } } }, { type: 'string' }] })
    expect(errors[0]!.path).toBe('/x')
  })
})

describe('markdown export', () => {
  test('reading order with frames as sections', () => {
    const store = new InkspaceStore()
    applyOps(store, [
      { op: 'create', shape: { id: '$f', type: 'frame', x: 0, y: 0, w: 600, h: 400, props: { name: 'Plan' } } },
      { op: 'create', shape: { type: 'doc', x: 20, y: 40, parentId: '$f', text: '## Goals\n- ship' } },
      { op: 'create', shape: { type: 'sticky', x: 700, y: 0, text: 'Loose idea' } },
    ])
    const md = exportMarkdown(store)
    expect(md.indexOf('## Plan')).toBeLessThan(md.indexOf('## Goals'))
    expect(md).toContain('Loose idea')
  })
})

describe('applyOps batch integrity', () => {
  const setup = () => {
    const store = new InkspaceStore()
    store.ensureDefaultPage()
    const r = applyOps(store, [
      { op: 'create', shape: { id: 'shape:a', type: 'rect', x: 0, y: 0 } },
      { op: 'create', shape: { id: 'shape:b', type: 'rect', x: 300, y: 0 } },
    ])
    expect(r.ok).toBe(true)
    return store
  }
  const snapshot = (store: InkspaceStore) => JSON.stringify(store.toJSON())

  test('referring to a shape deleted earlier in the batch rejects the whole batch', () => {
    const store = setup()
    const before = snapshot(store)
    for (const second of [
      { op: 'connect', from: 'shape:a', to: 'shape:b' },
      { op: 'move', ids: ['shape:a'], x: 10, y: 10 },
      { op: 'group', ids: ['shape:a', 'shape:b'] },
      { op: 'reorder', ids: ['shape:a'], to: 'front' },
      { op: 'setText', id: 'shape:a', text: 'x' },
    ] as const) {
      const r = applyOps(store, [{ op: 'delete', ids: ['shape:a'] }, second as any])
      expect(r.ok).toBe(false)
      expect(snapshot(store)).toBe(before)
    }
  })

  test('explicit ids never overwrite existing shapes or pages', () => {
    const store = setup()
    const before = snapshot(store)
    expect(applyOps(store, [{ op: 'connect', from: 'shape:a', to: 'shape:b', id: 'shape:a' }]).ok).toBe(false)
    expect(applyOps(store, [{ op: 'group', ids: ['shape:b'], id: 'shape:a' }]).ok).toBe(false)
    const page = store.getPages()[0]!.id
    expect(applyOps(store, [{ op: 'createPage', name: 'Again', id: page }]).ok).toBe(false)
    expect(snapshot(store)).toBe(before)
  })

  test('parent cycles are rejected', () => {
    const store = setup()
    expect(applyOps(store, [{ op: 'update', id: 'shape:a', parentId: 'shape:a' }]).ok).toBe(false)
    const g = applyOps(store, [{ op: 'group', id: '$g', ids: ['shape:a', 'shape:b'] }])
    expect(g.ok).toBe(true)
    expect(applyOps(store, [{ op: 'update', id: g.ids.$g!, parentId: 'shape:a' }]).ok).toBe(false)
  })

  test('moving a shape to another page checks the page and brings children along', () => {
    const store = setup()
    expect(applyOps(store, [{ op: 'update', id: 'shape:a', pageId: 'page:nope' }]).ok).toBe(false)
    const r = applyOps(store, [
      { op: 'createPage', name: 'Two', id: 'page:two' },
      { op: 'group', id: '$g', ids: ['shape:a', 'shape:b'] },
    ])
    expect(r.ok).toBe(true)
    expect(applyOps(store, [{ op: 'update', id: r.ids.$g!, pageId: 'page:two' }]).ok).toBe(true)
    expect(store.getShape('shape:a')!.pageId).toBe('page:two')
    expect(store.getShape('shape:b')!.pageId).toBe('page:two')
  })

  test('ungroup then reuse of the group id is rejected', () => {
    const store = setup()
    const g = applyOps(store, [{ op: 'group', id: '$g', ids: ['shape:a'] }])
    expect(applyOps(store, [{ op: 'ungroup', id: g.ids.$g! }, { op: 'setText', id: g.ids.$g!, text: 'x' }]).ok).toBe(false)
    expect(store.getShape('shape:a')!.parentId).toBe(g.ids.$g!)
  })
})

describe('single-page boards', () => {
  test('createPage ops are rejected when pages are off, and nothing in the batch applies', () => {
    const store = new InkspaceStore()
    const res = applyOps(store, [{ op: 'create', shape: { type: 'rect' } }, { op: 'createPage', name: 'Two' }], { pages: false })
    expect(res.errors[0]!.message).toContain('single page')
    expect(store.getPages().length).toBeLessThanOrEqual(1)
    expect(applyOps(store, [{ op: 'createPage', name: 'Two' }]).errors).toEqual([])
  })
})

test('the sans, mono and hand fonts are built in and come first', async () => {
  const { BUILTIN_FONTS, INKSPACE_FONT_CSS } = await import('../src/shapes/fonts')
  const { THEMES } = await import('../src/shapes/styles')
  for (const [key, { family, css }] of Object.entries(BUILTIN_FONTS) as [keyof typeof BUILTIN_FONTS, { family: string; css: string }][]) {
    expect(INKSPACE_FONT_CSS).toContain(css)
    expect(css).toContain(`font-family:'${family}'`)
    expect(css).toContain('data:font/woff2;base64,')
    // The fonts ship inside the bundle: a full, un-subset Iosevka would add megabytes.
    expect(css.length).toBeLessThan(100_000)
    for (const theme of Object.values(THEMES)) {
      if (theme.name === 'paper' && key === 'sans') continue // paper sets its sans text in serif
      expect(theme.fonts[key].startsWith(`'${family}'`)).toBe(true)
    }
  }
})

test('shapes with text default to the hand font, and doc cards take a font', () => {
  const store = new InkspaceStore()
  for (const type of ['rect', 'text', 'sticky', 'doc', 'arrow', 'node'] as const) {
    expect(store.createShape({ type }).props.font).toBe('hand')
  }
  const result = applyOps(store, [{ op: 'create', shape: { id: '$d', type: 'doc', text: '# Notes', props: { font: 'serif' } } }])
  expect(result.errors).toEqual([])
  expect(store.getShape(result.ids.$d!)!.props.font).toBe('serif')
})
