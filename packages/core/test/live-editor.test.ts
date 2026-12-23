import { describe, expect, test } from 'bun:test'
import { analyzeLines, cellSafe, liveInline, renderTable, rowCells } from '../src/markdown/live-editor'

/** Visible text of editable HTML, minus decorations (images, checkboxes). */
const textOf = (html: string) =>
  html
    .replace(/<img[^>]*>/g, '')
    .replace(/<br>/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')

describe('live editor', () => {
  test('inline HTML text is exactly the markdown source (so offsets map 1:1)', () => {
    for (const src of [
      'plain text',
      'some **bold** and *em* and __strong__ and _em_',
      '<mark>highlight</mark> ~~gone~~ `code` ``co`de``',
      'a [link **bold**](https://x.io) and ![img](https://x.io/a.png) and https://auto.link/path.',
      'escaped \\*not em\\* and snake_case_name and 2 * 3 * 4',
      '<script>alert(1)</script> & "quotes"',
      'unclosed **bold and `tick',
    ]) expect(textOf(liveInline(src))).toBe(src)
  })

  test('inline renders real formatting tags', () => {
    expect(liveInline('**b**')).toContain('<strong>')
    expect(liveInline('<mark>m</mark>')).toContain('<mark>m</mark>')
    expect(liveInline('==m==')).not.toContain('<mark>')
    expect(liveInline('<b>x</b>')).toContain('<b>x</b>') // simple inline HTML renders
    expect(liveInline('<script>alert(1)</script>')).not.toContain('<script')
    expect(liveInline('<img src=x onerror=alert(1)>')).not.toContain('<img')
    expect(liveInline('<b onclick=alert(1)>x</b>')).not.toContain('<b ')
    expect(liveInline('![x](javascript:alert(1))')).not.toContain('<img')
  })

  test('classifies lines and groups tables and fenced code', () => {
    const lines = ['# T', '', '- a', '  - b', '1. c', '- [x] d', '> q', '---', '| a | b |', '| -- | -- |', '| 1 | 2 |', '```', 'code', '```', 'p']
    const kinds = analyzeLines(lines).map((l) => l.kind)
    expect(kinds).toEqual(['h', 'blank', 'ul', 'ul', 'ol', 'task', 'quote', 'hr', 'table', 'table', 'table', 'fence', 'code', 'fence', 'p'])
    const info = analyzeLines(lines)
    expect(info[3]!.indent).toBe(1)
    expect(info[5]!.done).toBe(true)
    expect(info[9]!.block).toBe(8)
    expect(info[10]!.blockEnd).toBe(10)
    expect(info[12]!.block).toBe(11)
  })

  test('an unclosed fence runs to the end', () => {
    expect(analyzeLines(['```', 'a', 'b']).map((l) => l.kind)).toEqual(['fence', 'code', 'code'])
  })

  test('splits table rows into cells like the renderer', () => {
    const cells = (l: string) => rowCells(l).map((c) => l.slice(c.from, c.to))
    expect(cells('| a | b |')).toEqual(['a', 'b'])
    expect(cells('a | b')).toEqual(['a', 'b'])
    expect(cells('| a \\| x | **b** |')).toEqual(['a \\| x', '**b**'])
    expect(cells('|  | b |')).toEqual(['', 'b'])
    expect(rowCells('| a | b |').map((c) => c.closed)).toEqual([true, true])
    expect(rowCells('a | b').map((c) => c.closed)).toEqual([true, false])
    // An empty cell's caret sits after one space, inside the pipes.
    const empty = rowCells('|   | b |')[0]!
    expect([empty.from, empty.to]).toEqual([2, 2])
  })

  test('typed cell text keeps the row intact', () => {
    expect(cellSafe('a|b\nc')).toBe('a\\|b c')
    expect(cellSafe('a\\|b')).toBe('a\\|b')
  })

  test('grid cells carry their source offsets', () => {
    const lines = ['| a | **b** |', '| --- | :-: |', '| 1 |']
    const starts = [0, 14, 28]
    const html = renderTable(lines, 0, 2, starts)
    expect(html).toContain('data-from="2" data-to="3"')
    expect(html).toContain('text-align:center')
    expect(html).toContain('<strong>')
    expect(html).toContain('md-cell-missing') // the short last row
  })

  test('follows GFM block rules', () => {
    const kinds = (src: string) => analyzeLines(src.split('\n')).map((l) => l.kind)
    expect(kinds('Title\n---')).toEqual(['h', 'setext'])
    expect(kinds('---')).toEqual(['hr'])
    expect(kinds('para\n\n    code\n    more')).toEqual(['p', 'blank', 'icode', 'icode'])
    expect(kinds('para\n    lazy')).toEqual(['p', 'p'])
    expect(kinds('- item\n\n    nested para')).toEqual(['ul', 'blank', 'p'])
    expect(kinds('<details>\n<summary>x</summary>\n\nbody')).toEqual(['html', 'html', 'blank', 'p'])
    expect(kinds('[ref]: https://a.b\n[^1]: note')).toEqual(['ref', 'fndef'])
    expect(kinds('a | b\n- | -')).toEqual(['p', 'ul']) // a list item wins over a delimiter row
    expect(kinds('a | b\n-- | --\nrow\n> q')).toEqual(['table', 'table', 'table', 'quote'])
    expect(kinds('one\n2. two')).toEqual(['p', 'p']) // only 1. interrupts a paragraph
    const info = analyzeLines(['first', 'second', 'third'])
    expect(info.map((l) => [l.block, l.blockEnd])).toEqual([[0, 2], [0, 2], [0, 2]])
    expect(analyzeLines(['> [!TIP]', '> text'])[1]!.alert).toBe('tip')
  })
})

