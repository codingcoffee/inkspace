import { describe, expect, test } from 'bun:test'
import { agentOpsSchema, applyOps, InkspaceStore, MAX_TEXT, OP_NAMES, OP_SCHEMAS, opsGuide, validate } from '../src/model'

describe('appendText', () => {
  test('adds text to the end, in parts, and merges with concurrent edits', () => {
    const store = new InkspaceStore()
    const r = applyOps(store, [
      { op: 'create', shape: { id: '$d', type: 'doc', text: '# Spec' } },
      { op: 'appendText', id: '$d', text: '\n\n## Part one' },
    ])
    expect(r.errors).toEqual([])
    const id = r.ids.$d!
    expect(applyOps(store, [{ op: 'appendText', id, text: '\n\n## Part two' }]).ok).toBe(true)
    expect(store.getShape(id)!.text).toBe('# Spec\n\n## Part one\n\n## Part two')
    expect(r.updated).toContain(id)
  })

  test('refuses text past the limit, counting earlier ops in the batch', () => {
    const store = new InkspaceStore()
    const id = applyOps(store, [{ op: 'create', shape: { id: '$d', type: 'doc', text: 'x'.repeat(MAX_TEXT - 10) } }]).ids.$d!
    const r = applyOps(store, [
      { op: 'appendText', id, text: 'y'.repeat(5) },
      { op: 'appendText', id, text: 'z'.repeat(6) },
    ])
    expect(r.ok).toBe(false)
    expect(r.errors).toEqual([{ op: 1, path: '/text', message: expect.stringContaining('at most 200000') }])
    expect(store.getShape(id)!.text.length).toBe(MAX_TEXT - 10)
  })

  test('needs a shape that exists', () => {
    const r = applyOps(new InkspaceStore(), [{ op: 'appendText', id: 'shape:nope', text: 'hi' }])
    expect(r.errors[0]!.message).toContain('unknown shape')
  })
})

describe('deny', () => {
  test('refuses the listed ops, naming them, and applies nothing', () => {
    const store = new InkspaceStore()
    const r = applyOps(store, [
      { op: 'create', shape: { type: 'rect' } },
      { op: 'createPage', name: 'Two' },
    ], { deny: ['createPage'] })
    expect(r.ok).toBe(false)
    expect(r.errors).toEqual([{ op: 1, path: '/op', message: 'the createPage op is turned off on this board' }])
    expect(store.allShapes()).toHaveLength(0)
    expect(store.getPages()).toHaveLength(0)
  })
})

describe('highlight boxes over text', () => {
  const board = () => {
    const store = new InkspaceStore()
    const r = applyOps(store, [
      { op: 'create', shape: { id: '$doc', type: 'doc', x: 0, y: 0, w: 400, h: 300, text: '# Notes\n\nSome words' } },
      { op: 'create', shape: { id: '$box', type: 'rect', x: 600, y: 0, w: 100, h: 100, text: 'A label' } },
    ])
    return { store, doc: r.ids.$doc! }
  }

  test('a box that cuts into a doc is refused, saying what to use instead', () => {
    const { store, doc } = board()
    const r = applyOps(store, [{ op: 'highlight', box: { x: 20, y: 40, w: 200, h: 20 } }])
    expect(r.ok).toBe(false)
    expect(r.errors[0]!.path).toBe('/box')
    expect(r.errors[0]!.message).toContain(doc)
    expect(r.errors[0]!.message).toContain('use the mark op with quotes')
    // With a live editor, the fix is highlight with shape + quote.
    const live = applyOps(store, [{ op: 'highlight', box: { x: 20, y: 40, w: 200, h: 20 } }], { locateText: () => null })
    expect(live.errors[0]!.message).toContain('shape + quote')
  })

  test('boxes around a whole card, over other shapes, or in empty space are fine', () => {
    const { store } = board()
    expect(applyOps(store, [{ op: 'highlight', style: 'circle', box: { x: -10, y: -10, w: 420, h: 320 } }]).errors).toEqual([])
    expect(applyOps(store, [{ op: 'highlight', box: { x: 610, y: 40, w: 50, h: 20 } }]).errors).toEqual([])
    expect(applyOps(store, [{ op: 'highlight', box: { x: 0, y: 900, w: 50, h: 20 } }]).errors).toEqual([])
  })
})

describe('the operations guide and schema', () => {
  test('cover every op, and leave out refused ones', () => {
    const guide = opsGuide({ liveEditor: true })
    for (const op of OP_NAMES) expect(guide).toContain(`- \`${op}\``)
    expect(OP_NAMES).toEqual(Object.keys(OP_SCHEMAS) as typeof OP_NAMES)
    const limited = opsGuide({ deny: ['comment', 'reply', 'resolve', 'createPage'] })
    for (const op of ['comment', 'reply', 'resolve', 'createPage']) expect(limited).not.toContain(`- \`${op}\``)
    expect(limited).not.toContain('Comments:')
    expect(limited).toContain('Marking text:')
    expect(opsGuide({ deny: ['mark'] })).not.toContain('Marking text:')
  })

  test('without a live editor, highlight has no quote targets', () => {
    const live = opsGuide({ liveEditor: true })
    const server = opsGuide()
    expect(live).toContain('shape + quote')
    expect(server).toContain('use mark for words')
    const schema = agentOpsSchema({ deny: ['createPage'] })
    const items = (schema.items as { anyOf: { properties: Record<string, { const?: string }> }[] }).anyOf
    const highlight = items.find((s) => s.properties.op!.const === 'highlight')!
    expect(highlight.properties.quote).toBeUndefined()
    expect(items.some((s) => s.properties.op!.const === 'createPage')).toBe(false)
    expect(validate([{ op: 'appendText', id: 'a', text: 'b' }], schema)).toEqual([])
    expect(validate([{ op: 'mark', id: 'a', quotes: [{ quote: 'b', occurrence: 2 }] }], schema)).toEqual([])
    expect(validate([{ op: 'mark', id: 'a', quotes: [{ quote: 'b', occurrence: 0 }] }], schema)).not.toEqual([])
  })
})
