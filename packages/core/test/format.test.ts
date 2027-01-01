import { describe, expect, test } from 'bun:test'
import { activeFormats, applyFormat, inlineSpans, sourceDoc, type Format } from '../src/markdown/format'
import { liveInline } from '../src/markdown/live-editor'

/** ⟦ and ⟧ mark the selection, ‸ a caret; returns the result marked the same way. */
function run(src: string, ...formats: Format[]): string | null {
  let out: string | null = src
  for (const f of formats) out = step(out!, f)
  return out
}
function parse(src: string) {
  const at = src.indexOf('‸')
  if (at >= 0) return { text: src.replace('‸', ''), s: at, t: at }
  const s = src.indexOf('⟦')
  return { text: src.replace(/[⟦⟧]/g, ''), s, t: src.indexOf('⟧') - 1 }
}
function step(src: string, f: Format): string | null {
  const { text, s, t } = parse(src)
  const c = applyFormat(sourceDoc(text), s, t, f)
  if (!c) return null
  let next = text
  for (const e of [...c.edits].reverse()) next = next.slice(0, e.from) + e.insert + next.slice(e.to)
  return c.start === c.end ? `${next.slice(0, c.start)}‸${next.slice(c.start)}` : `${next.slice(0, c.start)}⟦${next.slice(c.start, c.end)}⟧${next.slice(c.end)}`
}
const active = (src: string) => {
  const { text, s, t } = parse(src)
  return [...activeFormats(sourceDoc(text), s, t)].sort()
}

describe('inline formats', () => {
  test('toggle on and off, keeping the selection', () => {
    for (const [f, on] of [['bold', '**⟦b⟧**'], ['italic', '*⟦b⟧*'], ['strike', '~~⟦b⟧~~'], ['mark', '<mark>⟦b⟧</mark>'], ['code', '`⟦b⟧`']] as [Format, string][]) {
      expect(run('a ⟦b⟧ c', f)).toBe(`a ${on} c`)
      expect(run('a ⟦b⟧ c', f, f)).toBe('a ⟦b⟧ c')
    }
  })

  test('bold and italic stack and come off separately', () => {
    expect(run('⟦x⟧', 'bold', 'italic')).toBe('***⟦x⟧***')
    expect(active('***⟦x⟧***')).toEqual(['bold', 'italic'])
    expect(run('***⟦x⟧***', 'bold')).toBe('*⟦x⟧*')
    expect(run('***⟦x⟧***', 'italic')).toBe('**⟦x⟧**')
  })

  test('a caret formats its word, leaves the span it is in, or opens empty markers', () => {
    expect(run('a wo‸rd b', 'bold')).toBe('a **wo‸rd** b')
    expect(run('a **wo‸rd** b', 'bold')).toBe('a wo‸rd b')
    expect(run('a ‸', 'bold')).toBe('a **‸**')
    expect(run('a ‸', 'bold', 'italic')).toBe('a ***‸***')
    expect(run('‸', 'bold', 'italic', 'bold', 'italic')).toBe('‸')
    expect(run('‸', 'strike', 'strike')).toBe('‸')
  })

  test('markers stay inside list items, headings, lines and table cells', () => {
    expect(run('⟦- a\n- b\n\n## c⟧', 'bold')).toBe('⟦- **a**\n- **b**\n\n## **c⟧**')
    expect(run('| ⟦a | b⟧ |\n| - | - |\n| c | d |', 'bold')).toBe('| **⟦a** | **b⟧** |\n| - | - |\n| c | d |')
    expect(run('⟦ab ⟧cd', 'bold')).toBe('**⟦ab** ⟧cd')
  })

  test('part of a span comes off on its own', () => {
    expect(run('**one ⟦two⟧ three**', 'bold')).toBe('**one** ⟦two⟧ **three**')
    expect(run('**one ⟦two⟧**', 'bold')).toBe('**one** ⟦two⟧')
  })

  test('joins existing spans and never crosses others', () => {
    expect(run('⟦a **b** c⟧', 'bold')).toBe('**⟦a b c⟧**')
    expect(run('a *b ⟦c* d⟧', 'bold')).toBe('a ***b ⟦c* d⟧**')
    expect(run('see ⟦x [la⟧bel](http://a.b) y', 'bold')).toBe('see **⟦x [la⟧bel](http://a.b)** y')
  })

  test('nothing applies inside code', () => {
    expect(run('```\n⟦a⟧\n```', 'bold')).toBeNull()
    expect(run('`a‸ b`', 'bold')).toBeNull()
    expect(run('⟦a`b⟧', 'code')).toBe('``⟦a`b⟧``')
  })

  test('links', () => {
    expect(run('a ⟦b⟧', 'link')).toBe('a [b](⟦https://⟧)')
    expect(run('a [b‸c](http://x.y) d', 'link')).toBe('a b‸c d')
    expect(active('a [b‸c](http://x.y) d')).toEqual(['link'])
  })

  test('spans report the offsets of markers', () => {
    const src = 'a **b *c*** <b>d</b> [e](u) `f`'
    expect(inlineSpans(src).map((x) => [src.slice(x.from, x.to), src.slice(x.innerFrom, x.innerTo)])).toEqual([
      ['**b *c***', 'b *c*'], ['*c*', 'c'], ['<b>d</b>', 'd'], ['[e](u)', 'e'], ['`f`', 'f'],
    ])
  })
})

describe('block formats', () => {
  test('headings switch level and toggle off', () => {
    expect(run('ti‸tle', 'h1')).toBe('# ti‸tle')
    expect(run('# ti‸tle', 'h3')).toBe('### ti‸tle')
    expect(run('# ti‸tle', 'h1')).toBe('ti‸tle')
    expect(run('# ti‸tle', 'h4', 'h5')).toBe('##### ti‸tle')
    expect(active('##### ti‸tle')).toEqual(['h5'])
    expect(run('‸', 'h2')).toBe('## ‸')
    expect(run('Ti‸tle\n===\nx', 'h1')).toBe('Ti‸tle\n\nx')
    expect(run('Ti‸tle\n===', 'h2')).toBe('## Ti‸tle')
  })

  test('lists convert, number and toggle off without merging lines', () => {
    expect(run('⟦a\nb\nc⟧', 'ol')).toBe('1. ⟦a\n2. b\n3. c⟧')
    expect(run('1. x\n‸y', 'ol')).toBe('1. x\n2. ‸y')
    expect(run('- ⟦a\n  - b⟧', 'task')).toBe('- [ ] ⟦a\n  - [ ] b⟧')
    expect(run('- [x] a‸', 'ul')).toBe('- a‸')
    expect(run('⟦- a\n- b⟧', 'ul')).toBe('⟦a\n\nb⟧')
    expect(run('- a\n- b‸\n- c', 'ul')).toBe('- a\n\nb‸\n- c')
    expect(run('text\n‸', 'ul')).toBe('text\n\n- ‸')
  })

  test('text next to a changed line stays a block of its own', () => {
    expect(run('# a‸\nbody', 'h1')).toBe('a‸\n\nbody')
    expect(run('one\ntw‸o\nthree', 'quote')).toBe('one\n> tw‸o\n\nthree')
    expect(run('⟦a\n\nb⟧', 'quote')).toBe('> ⟦a\n>\n> b⟧')
  })

  test('code blocks wrap and unwrap', () => {
    expect(run('‸', 'codeblock')).toBe('```\n‸\n```')
    expect(run('a‸', 'codeblock')).toBe('```\na‸\n```')
    expect(run('⟦a\nb⟧', 'codeblock')).toBe('```\n⟦a\nb⟧\n```')
    expect(run('⟦a\nb⟧', 'codeblock', 'codeblock')).toBe('⟦a\nb⟧')
    expect(run('```\n‸\n```', 'codeblock')).toBe('‸')
    expect(run('p\n```js\nx‸\n```\nq', 'codeblock')).toBe('p\n\nx‸\n\nq')
    expect(run('```\n⟦a\n```\nb⟧', 'codeblock')).toBe('````\n```\n⟦a\n```\nb⟧\n````')
  })

  test('tables go on a blank line or below the block, apart from other text', () => {
    const rows = '|  |  |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |'
    expect(run('‸', 'table')).toBe(`| ‸ ${rows}`)
    expect(run('a\n‸\nb', 'table')).toBe(`a\n\n| ‸ ${rows}\n\nb`)
    expect(run('on‸e\ntwo\n\nb', 'table')).toBe(`one\ntwo\n\n| ‸ ${rows}\n\nb`)
    expect(run('```\nx‸\n```', 'table')).toBe(`\`\`\`\nx\n\`\`\`\n\n| ‸ ${rows}`)
    expect(active(`| ‸ ${rows}`)).toEqual(['table'])
    expect(run(`| ‸ ${rows}`, 'table')).toBeNull()
  })

  test('active block', () => {
    expect(active('## a‸')).toEqual(['h2'])
    expect(active('- ⟦a\n- b⟧')).toEqual(['ul'])
    expect(active('- ⟦a\n\nb⟧')).toEqual([])
    expect(active('```\na‸\n```')).toEqual(['codeblock'])
    expect(run('| a‸ |\n| - |', 'h1')).toBeNull()
  })
})

test('nested emphasis shows as rendered in the live editor', () => {
  const shown = (s: string) => liveInline(s).replace(/<span class="md-mark">[^<]*<\/span>/g, '')
  expect(shown('***x***')).toBe('<strong><em>x</em></strong>')
  expect(shown('*a **b** c*')).toBe('<em>a <strong>b</strong> c</em>')
  expect(shown('*a **b***')).toBe('<em>a <strong>b</strong></em>')
  expect(shown('**a *b***')).toBe('<strong>a <em>b</em></strong>')
  expect(shown('**a** and *b* and 2 * 3')).toBe('<strong>a</strong> and <em>b</em> and 2 * 3')
})
