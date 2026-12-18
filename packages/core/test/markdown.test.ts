import { describe, expect, test } from 'bun:test'
import { highlightMarkdown } from '../src/markdown/highlight'
import { transformIndex } from '../src/markdown/editor'
import { markdownToPlain, renderInline, renderMarkdown, safeUrl, toggleTask } from '../src/markdown/render'

const textOf = (html: string) => html.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')

describe('render', () => {
  test('blocks', () => {
    const html = renderMarkdown('# Title\n\nSome **bold** and *em* text\nnext line\n\n- a\n- b\n  - nested\n\n1. one\n2. two\n\n> quote\n\n---\n\n```ts\nconst x = 1 < 2\n```')
    expect(html).toContain('<h1>Title</h1>')
    expect(html).toContain('<strong>bold</strong>')
    expect(html).toContain('<em>em</em>')
    expect(html).toContain('text<br>next line')
    expect(html).toContain('<ul><li>a</li><li>b<ul><li>nested</li></ul></li></ul>')
    expect(html).toContain('<ol><li>one</li><li>two</li></ol>')
    expect(html).toContain('<blockquote><p>quote</p></blockquote>')
    expect(html).toContain('<hr>')
    expect(html).toContain('<pre data-lang="ts"><code>const x = 1 &lt; 2</code></pre>')
  })
  test('tasks carry source lines and toggle', () => {
    const src = 'Todo\n\n- [ ] write\n- [x] test'
    const html = renderMarkdown(src, { interactiveTasks: true })
    expect(html).toContain('data-line="2"')
    expect(html).toContain('data-line="3" checked')
    expect(toggleTask(src, 2)).toBe('Todo\n\n- [x] write\n- [x] test')
    expect(toggleTask(src, 3)).toBe('Todo\n\n- [ ] write\n- [ ] test')
  })
  test('nested task lines are offset correctly', () => {
    const html = renderMarkdown('- parent\n  - [ ] child')
    expect(html).toContain('data-line="1"')
  })
  test('tables', () => {
    const html = renderMarkdown('| a | b |\n|:--|--:|\n| 1 | 2 |')
    expect(html).toContain('<th style="text-align:left">a</th>')
    expect(html).toContain('<td style="text-align:right">2</td>')
  })
  test('inline', () => {
    expect(renderInline('`a*b*`')).toBe('<code>a*b*</code>')
    expect(renderInline('snake_case_name')).toBe('snake_case_name')
    expect(renderInline('***both***')).toBe('<strong><em>both</em></strong>')
    expect(renderInline('~~gone~~ ==hl==')).toBe('<del>gone</del> <mark>hl</mark>')
    expect(renderInline('\\*not em\\*')).toBe('*not em*')
    expect(renderInline('see https://example.com.')).toContain('href="https://example.com"')
  })
})

describe('xss safety', () => {
  const evil = [
    '<script>alert(1)</script>',
    '<img src=x onerror=alert(1)>',
    '[x](javascript:alert(1))',
    '[x](JaVaScRiPt:alert(1))',
    '[x]( javascript:alert(1))',
    '![x](javascript:alert(1))',
    '![x](data:text/html;base64,PHNjcmlwdD4=)',
    '[x](data:text/html,<script>alert(1)</script>)',
    '[x](vbscript:msgbox)',
    '[x](//evil.com)',
    '[x" onmouseover="alert(1)](https://ok.com)',
    '[x](https://ok.com" onmouseover="alert(1))',
    '```\n</code><script>alert(1)</script>\n```',
    '| <b onclick=x> | b |\n|--|--|\n| c | d |',
  ]
  /** Parse the HTML for real and collect every element and attribute. */
  async function elements(html: string) {
    const found: { tag: string; attrs: [string, string][] }[] = []
    await new HTMLRewriter()
      .on('*', { element: (el) => void found.push({ tag: el.tagName, attrs: [...el.attributes] }) })
      .transform(new Response(html))
      .text()
    return found
  }
  const ALLOWED_TAGS = new Set(['p', 'br', 'a', 'img', 'strong', 'em', 'del', 'mark', 'code', 'pre', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'input', 'blockquote', 'hr', 'table', 'thead', 'tbody', 'tr', 'th', 'td'])
  for (const src of evil) {
    test(src, async () => {
      for (const el of await elements(renderMarkdown(src))) {
        expect(ALLOWED_TAGS.has(el.tag)).toBe(true)
        for (const [name, value] of el.attrs) {
          expect(name.startsWith('on')).toBe(false)
          if (name === 'href' || name === 'src') {
            expect(value).not.toMatch(/^\s*(javascript|vbscript|data:text)/i)
            expect(value.startsWith('//')).toBe(false)
          }
        }
      }
    })
  }
  test('allows raster data images', () => {
    expect(renderMarkdown('![p](data:image/png;base64,AAAA)')).toContain('src="data:image/png;base64,AAAA"')
  })
})

describe('highlight', () => {
  const samples = [
    '# Heading **bold**\n- [ ] task with `code`\n> quote [link](https://x.y)\n```js\nlet a = "<b>"\n```\n| a | b |\n1. item _em_ ~~del~~',
    'plain <script>&amp;</script> text',
    '***x*** __y__ \\* escaped',
  ]
  test('text content is preserved exactly', () => {
    for (const s of samples) expect(textOf(highlightMarkdown(s))).toBe(s)
  })
})

describe('plain', () => {
  test('strips markers', () => {
    expect(markdownToPlain('# Hi **there**\n- [x] done\n- item\n[link](https://a.b)')).toBe('Hi there\n☑ done\n• item\nlink')
  })
})

describe('review regressions', () => {
  test('safeUrl rejects javascript: hidden by tabs, newlines or control characters', () => {
    for (const evil of ['java\tscript:alert(1)', 'java\nscript:alert(1)', '\u0001javascript:alert(1)', ' \u0000javascript:alert(1)', 'javascript\u0000:alert(1)', 'JaVaScRiPt:alert(1)']) {
      expect(safeUrl(evil)).toBe('#')
    }
    const html = renderMarkdown('[x](java\tscript:alert(1))')
    expect(html).not.toContain('script:')
    expect(safeUrl('https://example.com/a b')).toBe('https://example.com/a b')
  })

  test('task checkboxes inside blockquotes toggle their own line', () => {
    const src = '- [ ] a\n> - [ ] b'
    const html = renderMarkdown(src, { interactiveTasks: true })
    expect(html).toContain('data-line="1"')
    expect(toggleTask(src, 1)).toBe('- [ ] a\n> - [x] b')
  })
})

describe('IME rebase', () => {
  test('transformIndex maps positions through remote inserts and deletes', () => {
    // "hello world": remote inserts "big " at 6.
    const ins = [{ retain: 6 }, { insert: 'big ' }]
    expect(transformIndex(11, ins, false)).toBe(15)
    expect(transformIndex(3, ins, false)).toBe(3)
    expect(transformIndex(6, ins, false)).toBe(10)
    expect(transformIndex(6, ins, true)).toBe(6)
    // Remote deletes "lo w" (3..7).
    const del = [{ retain: 3 }, { delete: 4 }]
    expect(transformIndex(9, del, false)).toBe(5)
    expect(transformIndex(5, del, false)).toBe(3)
    expect(transformIndex(2, del, false)).toBe(2)
  })
})
