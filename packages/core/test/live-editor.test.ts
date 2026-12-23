import { describe, expect, test } from 'bun:test'
import { analyzeLines, liveInline } from '../src/markdown/live-editor'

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
      '==highlight== ~~gone~~ `code` ``co`de``',
      'a [link **bold**](https://x.io) and ![img](https://x.io/a.png) and https://auto.link/path.',
      'escaped \\*not em\\* and snake_case_name and 2 * 3 * 4',
      '<script>alert(1)</script> & "quotes"',
      'unclosed **bold and `tick',
    ]) expect(textOf(liveInline(src))).toBe(src)
  })

  test('inline renders real formatting tags', () => {
    expect(liveInline('**b**')).toContain('<strong>')
    expect(liveInline('==m==')).toContain('<mark>')
    expect(liveInline('<b>x</b>')).not.toContain('<b>')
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
})
