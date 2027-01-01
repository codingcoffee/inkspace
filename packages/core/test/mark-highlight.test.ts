import { describe, expect, test } from 'bun:test'
import { applyOps, InkspaceStore } from '../src/model'
import { applyTextEdits, markEdits, type Quote } from '../src/model/mark'

const mk = (text: string, quotes: Quote[], opts = {}) => applyTextEdits(text, markEdits(text, quotes, opts).edits)

describe('markEdits', () => {
  test('wraps a quote, or every occurrence with all', () => {
    expect(mk('the cat sat on the mat', ['cat'])).toBe('the <mark>cat</mark> sat on the mat')
    expect(mk('the cat sat on the cat', ['cat'], { all: true })).toBe('the <mark>cat</mark> sat on the <mark>cat</mark>')
  })

  test('a quote that appears more than once must say which', () => {
    const text = 'the cat sat on the cat mat'
    const r = markEdits(text, ['cat'])
    expect(r.edits).toEqual([])
    expect(r.problems).toHaveLength(1)
    expect(r.problems[0]!.message).toContain('appears 2 times')
    expect(r.problems[0]!.message).toContain('"occurrence"')
    expect(mk(text, [{ quote: 'cat', occurrence: 2 }])).toBe('the cat sat on the <mark>cat</mark> mat')
    expect(mk(text, [{ quote: 'cat', context: 'cat mat' }])).toBe('the cat sat on the <mark>cat</mark> mat')
    expect(mk(text, [{ quote: 'cat', context: 'the cat sat' }])).toBe('the <mark>cat</mark> sat on the cat mat')
    // occurrence counts within the context
    expect(mk('a b a | a b a', [{ quote: 'a', context: '| a b a', occurrence: 2 }])).toBe('a b a | a b <mark>a</mark>')
  })

  test('explains occurrence and context that do not fit', () => {
    const text = 'the cat sat on the cat mat'
    expect(markEdits(text, [{ quote: 'cat', occurrence: 3 }]).problems[0]!.message).toContain('appears 2 times')
    expect(markEdits(text, [{ quote: 'cat', context: 'the' }]).problems[0]!.message).toContain('give a longer context')
    expect(markEdits(text, [{ quote: 'cat', context: 'a dog' }]).problems[0]!.message).toContain('is not in the text')
    expect(markEdits(text, [{ quote: 'dog', context: 'cat mat' }]).problems[0]!.message).toContain('not found inside its context')
    expect(markEdits(text, ['dog']).missing).toEqual(['dog'])
  })

  test('removing needs to say which only when several occurrences are marked', () => {
    expect(mk('the <mark>cat</mark> sat on the cat', ['cat'], { remove: true })).toBe('the cat sat on the cat')
    expect(markEdits('<mark>cat</mark> and <mark>cat</mark>', ['cat'], { remove: true }).problems).toHaveLength(1)
    expect(mk('<mark>cat</mark> and <mark>cat</mark>', [{ quote: 'cat', occurrence: 2 }], { remove: true })).toBe('<mark>cat</mark> and cat')
  })

  test('reports quotes that are not in the text', () => {
    expect(markEdits('hello', ['bye']).missing).toEqual(['bye'])
  })

  test('tolerates whitespace differences', () => {
    expect(mk('a long\nsentence here', ['long sentence'])).toBe('a <mark>long</mark>\n<mark>sentence</mark> here')
  })

  test('keeps block markers outside the marks, line by line', () => {
    const md = '# Title\n\n- first point\n- second point\n> quoted'
    expect(mk(md, ['first point\n- second point'])).toBe('# Title\n\n- <mark>first point</mark>\n- <mark>second point</mark>\n> quoted')
    expect(mk(md, ['# Title'])).toBe('# <mark>Title</mark>\n\n- first point\n- second point\n> quoted')
    expect(mk('- [ ] task one', ['- [ ] task one'])).toBe('- [ ] <mark>task one</mark>')
  })

  test('does not double-mark and merges with overlapping marks', () => {
    expect(mk('a <mark>bold claim</mark> here', ['bold'])).toBe('a <mark>bold claim</mark> here')
    expect(mk('a <mark>bold claim</mark> here', ['claim</mark> here'])).toBe('a <mark>bold claim here</mark>')
    expect(mk('one two three', ['one two', 'two three'])).toBe('<mark>one two three</mark>')
  })

  test('removes marks overlapping the quotes, or all of them', () => {
    expect(mk('<mark>a</mark> b <mark>c</mark>', ['c'], { remove: true })).toBe('<mark>a</mark> b c')
    expect(mk('<mark>a</mark> b <mark>c</mark>', [], { remove: true })).toBe('a b c')
  })
})

describe('mark op', () => {
  test('edits the doc in place and validates quotes', () => {
    const store = new InkspaceStore()
    const res = applyOps(store, [{ op: 'create', shape: { id: '$d', type: 'doc', text: '# Plan\n\nShip the beta on Friday.\nThen rest.' } }])
    const id = res.ids.$d!
    expect(applyOps(store, [{ op: 'mark', id, quotes: ['Ship the beta on Friday.'] }]).errors).toEqual([])
    expect(store.getShape(id)!.text).toBe('# Plan\n\n<mark>Ship the beta on Friday.</mark>\nThen rest.')
    const bad = applyOps(store, [{ op: 'mark', id, quotes: ['Monday'] }])
    expect(bad.errors[0]!.message).toContain('not found')
    expect(store.getShape(id)!.text).toContain('<mark>Ship')
    applyOps(store, [{ op: 'mark', id, remove: true }])
    expect(store.getShape(id)!.text).toBe('# Plan\n\nShip the beta on Friday.\nThen rest.')
  })

  test('works on text created earlier in the same batch', () => {
    const store = new InkspaceStore()
    const res = applyOps(store, [
      { op: 'create', shape: { id: '$s', type: 'sticky', text: 'buy milk' } },
      { op: 'mark', id: '$s', quotes: ['milk'] },
    ])
    expect(res.errors).toEqual([])
    expect(store.getShape(res.ids.$s!)!.text).toBe('buy <mark>milk</mark>')
  })
})

describe('highlight op', () => {
  test('draws a highlighter stroke over each shape', () => {
    const store = new InkspaceStore()
    const res = applyOps(store, [
      { op: 'create', shape: { id: '$a', type: 'rect', x: 0, y: 0, w: 200, h: 80, text: 'API' } },
      { op: 'create', shape: { id: '$b', type: 'sticky', x: 400, y: 0, text: 'idea' } },
      { op: 'highlight', ids: ['$a', '$b'] },
      { op: 'highlight', ids: ['$a'], style: 'circle', color: 'red', id: '$ring' },
    ])
    expect(res.errors).toEqual([])
    const strokes = store.allShapes().filter((s) => s.type === 'draw')
    expect(strokes.length).toBe(3)
    for (const m of strokes) {
      expect(m.props.highlighter).toBe(true)
      expect((m.props.points as number[]).length % 3).toBe(0)
    }
    const swipe = strokes.find((m) => m.x < 100 && m.meta.highlight === 'highlight')!
    expect(swipe.props.color).toBe('yellow')
    // Covers the rect it highlights.
    expect(swipe.x).toBeLessThanOrEqual(0)
    expect(swipe.x + swipe.w).toBeGreaterThanOrEqual(200)
    const ring = store.getShape(res.ids.$ring!)!
    expect(ring.props.color).toBe('red')
    expect(ring.x).toBeLessThan(0)
    expect(ring.y + ring.h).toBeGreaterThan(80)
  })

  test('highlights a box, and needs a target', () => {
    const store = new InkspaceStore()
    const ok = applyOps(store, [{ op: 'highlight', box: { x: 10, y: 10, w: 300, h: 20 }, style: 'underline' }])
    expect(ok.errors).toEqual([])
    const line = store.getShape(ok.created[0]!)!
    expect(line.y).toBeGreaterThan(25)
    expect(applyOps(store, [{ op: 'highlight' }]).errors[0]!.message).toContain('give ids, shape + quote, or a box')
    expect(applyOps(store, [{ op: 'highlight', ids: ['shape:nope'] }]).errors[0]!.message).toContain('unknown shape')
  })
})

describe('highlight op over quoted text', () => {
  const setup = () => {
    const store = new InkspaceStore()
    const id = applyOps(store, [{ op: 'create', shape: { id: '$d', type: 'doc', x: 0, y: 0, text: 'alpha beta gamma' } }]).ids.$d!
    return { store, id }
  }

  test('draws one stroke per located line, or one loop for circle', () => {
    const { store, id } = setup()
    const lines = [{ x: 10, y: 10, w: 200, h: 28 }, { x: 10, y: 40, w: 120, h: 28 }]
    const locateText = (sid: string, quote: string) => (sid === id && quote === 'beta' ? lines : null)
    const res = applyOps(store, [{ op: 'highlight', shape: id, quote: 'beta' }], { locateText })
    expect(res.errors).toEqual([])
    expect(res.created.length).toBe(2)
    const first = store.getShape(res.created[0]!)!
    // One swipe inside the line, pen no wider than the line.
    expect(first.y).toBeGreaterThan(10)
    expect(first.y + first.h).toBeLessThan(38)
    expect(first.x).toBeGreaterThanOrEqual(10)
    const ring = applyOps(store, [{ op: 'highlight', shape: id, quote: 'beta', style: 'circle' }], { locateText })
    expect(ring.created.length).toBe(1)
  })

  test('rejects quotes it cannot find, and needs a live editor', () => {
    const { store, id } = setup()
    expect(applyOps(store, [{ op: 'highlight', shape: id, quote: 'zeta' }], { locateText: () => null }).errors[0]!.message).toContain('not found')
    expect(applyOps(store, [{ op: 'highlight', shape: id, quote: 'beta' }]).errors[0]!.message).toContain('live editor')
    expect(applyOps(store, [{ op: 'highlight', quote: 'beta' }]).errors[0]!.message).toContain('shape and quote')
  })
})

// These inputs once took quadratic time in regular expressions, which can't be
// interrupted (the Go engine's timeout doesn't stop them).
describe('markEdits on hostile text', () => {
  test('a line of unclosed <mark>s', () => {
    const text = '<mark>'.repeat(30_000) + ' tail'
    const t = performance.now()
    const { edits } = markEdits(text, ['tail'])
    expect(performance.now() - t).toBeLessThan(500)
    expect(applyTextEdits(text, edits).endsWith('<mark>tail</mark>')).toBe(true)
  })

  test('a quote that differs in whitespace, in long text', () => {
    const text = 'a  '.repeat(60_000) + 'b'
    const t = performance.now()
    const { edits, missing } = markEdits(text, ['a a\nb'])
    expect(performance.now() - t).toBeLessThan(500)
    expect(missing).toEqual([])
    expect(applyTextEdits(text, edits).endsWith('a  <mark>a  a  b</mark>')).toBe(true)
  })

  test('at most MAX_MARKS passages at once', () => {
    const text = 'x '.repeat(1001)
    expect(markEdits(text, ['x'], { all: true })).toEqual({ edits: [], missing: [], problems: [], tooMany: 1001 })
    expect(markEdits(text, ['x']).problems[0]!.message).toContain('appears more than 1000 times')
    expect(markEdits(text, [{ quote: 'x', occurrence: 1000 }]).edits.length).toBe(2)
    const store = new InkspaceStore()
    store.ensureDefaultPage()
    const r = applyOps(store, [{ op: 'create', shape: { id: '$t', type: 'text', text } }])
    const res = applyOps(store, [{ op: 'mark', id: r.ids.$t!, quotes: ['x'], all: true }])
    expect(res.ok).toBe(false)
    expect(res.errors[0]!.message).toContain('at most 1000')
  })
})

// The two ops once had each other's names: a call written for the old meaning must
// fail, not do the other thing.
test('mark and highlight refuse each other\'s arguments', () => {
  const store = new InkspaceStore()
  const id = applyOps(store, [{ op: 'create', shape: { id: '$d', type: 'doc', text: 'alpha beta' } }]).ids.$d!
  for (const op of [
    { op: 'highlight', id, quotes: ['beta'] },
    { op: 'highlight', id, remove: true },
    { op: 'mark', ids: [id] },
    { op: 'mark', shape: id, quote: 'beta' },
    { op: 'mark', box: { x: 0, y: 900, w: 50, h: 20 } },
  ]) {
    expect(applyOps(store, [op] as never).ok).toBe(false)
  }
  expect(store.getShape(id)!.text).toBe('alpha beta')
  expect(store.allShapes()).toHaveLength(1)
})
