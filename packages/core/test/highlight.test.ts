import { describe, expect, test } from 'bun:test'
import { applyOps, NapkinStore } from '../src/model'
import { applyTextEdits, highlightEdits } from '../src/model/highlight'

const hl = (text: string, quotes: string[], opts = {}) => applyTextEdits(text, highlightEdits(text, quotes, opts).edits)

describe('highlightEdits', () => {
  test('wraps the first occurrence of a quote', () => {
    expect(hl('the cat sat on the cat', ['cat'])).toBe('the ==cat== sat on the cat')
    expect(hl('the cat sat on the cat', ['cat'], { all: true })).toBe('the ==cat== sat on the ==cat==')
  })

  test('reports quotes that are not in the text', () => {
    expect(highlightEdits('hello', ['bye']).missing).toEqual(['bye'])
  })

  test('tolerates whitespace differences', () => {
    expect(hl('a long\nsentence here', ['long sentence'])).toBe('a ==long==\n==sentence== here')
  })

  test('keeps block markers outside the marks, line by line', () => {
    const md = '# Title\n\n- first point\n- second point\n> quoted'
    expect(hl(md, ['first point\n- second point'])).toBe('# Title\n\n- ==first point==\n- ==second point==\n> quoted')
    expect(hl(md, ['# Title'])).toBe('# ==Title==\n\n- first point\n- second point\n> quoted')
    expect(hl('- [ ] task one', ['- [ ] task one'])).toBe('- [ ] ==task one==')
  })

  test('does not double-highlight and merges with overlapping marks', () => {
    expect(hl('a ==bold claim== here', ['bold'])).toBe('a ==bold claim== here')
    expect(hl('a ==bold claim== here', ['claim== here'])).toBe('a ==bold claim here==')
    expect(hl('one two three', ['one two', 'two three'])).toBe('==one two three==')
  })

  test('removes highlights overlapping the quotes, or all of them', () => {
    expect(hl('==a== b ==c==', ['c'], { remove: true })).toBe('==a== b c')
    expect(hl('==a== b ==c==', [], { remove: true })).toBe('a b c')
  })
})

describe('highlight op', () => {
  test('edits the doc in place and validates quotes', () => {
    const store = new NapkinStore()
    const res = applyOps(store, [{ op: 'create', shape: { id: '$d', type: 'doc', text: '# Plan\n\nShip the beta on Friday.\nThen rest.' } }])
    const id = res.ids.$d!
    expect(applyOps(store, [{ op: 'highlight', id, quotes: ['Ship the beta on Friday.'] }]).errors).toEqual([])
    expect(store.getShape(id)!.text).toBe('# Plan\n\n==Ship the beta on Friday.==\nThen rest.')
    const bad = applyOps(store, [{ op: 'highlight', id, quotes: ['Monday'] }])
    expect(bad.errors[0]!.message).toContain('not found')
    expect(store.getShape(id)!.text).toContain('==Ship')
    applyOps(store, [{ op: 'highlight', id, remove: true }])
    expect(store.getShape(id)!.text).toBe('# Plan\n\nShip the beta on Friday.\nThen rest.')
  })

  test('works on text created earlier in the same batch', () => {
    const store = new NapkinStore()
    const res = applyOps(store, [
      { op: 'create', shape: { id: '$s', type: 'sticky', text: 'buy milk' } },
      { op: 'highlight', id: '$s', quotes: ['milk'] },
    ])
    expect(res.errors).toEqual([])
    expect(store.getShape(res.ids.$s!)!.text).toBe('buy ==milk==')
  })
})
