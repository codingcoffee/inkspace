import { describe, expect, test } from 'bun:test'
import { highlightMarkdown } from '../src/markdown/highlight'
import { transformIndex } from '../src/markdown/editor'
import { joinSoftBreaks, markdownToPlain, renderInline, renderMarkdown, safeUrl, toggleTask } from '../src/markdown/render'

const textOf = (html: string) => html.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')

describe('render', () => {
  test('blocks', () => {
    const html = renderMarkdown('# Title\n\nSome **bold** and *em* text\nnext line\n\n- a\n- b\n  - nested\n\n1. one\n2. two\n\n> quote\n\n---\n\n```ts\nconst x = 1 < 2\n```')
    expect(html).toContain('<h1 data-anchor="title">Title</h1>')
    expect(html).toContain('<strong>bold</strong>')
    expect(html).toContain('<em>em</em>')
    // GFM: a single newline is a soft break, not <br>.
    expect(html).toContain('text\nnext line</p>')
    expect(html).toContain('<ul>\n<li>a</li>\n<li>b\n<ul>\n<li>nested</li>\n</ul>\n</li>\n</ul>')
    expect(html).toContain('<ol>\n<li>one</li>\n<li>two</li>\n</ol>')
    expect(html).toContain('<blockquote>\n<p>quote</p>\n</blockquote>')
    expect(html).toContain('<hr />')
    expect(html).toContain('<pre><code class="language-ts">const x = 1 &lt; 2\n</code></pre>')
  })
  test('tasks carry source lines and toggle', () => {
    const src = 'Todo\n\n- [ ] write\n- [x] test'
    const html = renderMarkdown(src, { interactiveTasks: true })
    expect(html).toContain('data-line="2"')
    expect(html).toMatch(/checked="" data-line="3"/)
    expect(toggleTask(src, 2)).toBe('Todo\n\n- [x] write\n- [x] test')
    expect(toggleTask(src, 3)).toBe('Todo\n\n- [ ] write\n- [ ] test')
  })
  test('nested task lines are offset correctly', () => {
    const html = renderMarkdown('- parent\n  - [ ] child')
    expect(html).toContain('data-line="1"')
  })
  test('tables', () => {
    const html = renderMarkdown('| a | b |\n|:--|--:|\n| 1 | 2 |')
    expect(html).toContain('<th align="left">a</th>')
    expect(html).toContain('<td align="right">2</td>')
  })
  test('inline', () => {
    expect(renderInline('`a*b*`')).toBe('<code>a*b*</code>')
    expect(renderInline('snake_case_name')).toBe('snake_case_name')
    expect(renderInline('***both***')).toBe('<em><strong>both</strong></em>')
    expect(renderInline('~~gone~~ <mark>hl</mark>')).toBe('<del>gone</del> <mark>hl</mark>')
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
    '<a href="javascript:alert(1)">x</a>',
    '<a href="jav&#x09;ascript:alert(1)">x</a>',
    '<a href="&#106;avascript:alert(1)">x</a>',
    '<img src="javascript:alert(1)">',
    '<img src=x onerror="alert(1)" />',
    '<div style="background:url(x)" onclick="alert(1)">x</div>',
    '<details open ontoggle=alert(1)>x</details>',
    '<iframe src="https://evil.com"></iframe>',
    '<svg onload=alert(1)><circle/></svg>',
    '<math><mi xlink:href="javascript:alert(1)">x</mi></math>',
    '<b title="a>b" onclick=alert(1)>x</b>',
    '<<script>script>alert(1)<</script>/script>',
    '<scr<script>ipt>alert(1)</script>',
    '<!-- <script>alert(1)</script> -->',
    '<style>@import url(https://evil.com/x.css)</style>',
    '<form action="https://evil.com"><input autofocus onfocus=alert(1)></form>',
    '<a href="https://ok.com" target="_self" rel="opener">x</a>',
    '<object data="x.swf"></object><embed src="x.swf">',
    '<base href="https://evil.com/">',
    '<meta http-equiv="refresh" content="0;url=https://evil.com">',
    '<link rel="stylesheet" href="https://evil.com/x.css">',
    'text <span class="x" id="toolbar" style="color:red">y</span>',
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
  const ALLOWED_TAGS = new Set(['p', 'br', 'a', 'img', 'strong', 'em', 'del', 'mark', 'code', 'pre', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'input', 'blockquote', 'hr', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'b', 'i', 'div', 'span', 'details', 'summary', 'sup', 'sub', 'section'])
  const SAFE_ATTRS = new Set(['href', 'src', 'alt', 'title', 'align', 'open', 'target', 'rel', 'loading', 'draggable', 'class', 'data-anchor', 'data-line', 'type', 'checked', 'disabled', 'start', 'data-footnotes', 'aria-label'])
  for (const src of evil) {
    test(src, async () => {
      for (const el of await elements(renderMarkdown(src))) {
        expect(ALLOWED_TAGS.has(el.tag)).toBe(true)
        for (const [name, value] of el.attrs) {
          expect(name.startsWith('on')).toBe(false)
          expect(SAFE_ATTRS.has(name)).toBe(true)
          if (name === 'target') expect(value).toBe('_blank')
          if (name === 'class') expect(value).toMatch(/^(task-list-item|contains-task-list|language-|footnote|markdown-alert)/)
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
    expect(markdownToPlain('a <mark>key</mark> point')).toBe('a key point')
  })
})

describe('joinSoftBreaks', () => {
  test('joins paragraph lines and keeps hard breaks, as a .md file does', () => {
    expect(joinSoftBreaks('a\nb')).toBe('a b')
    expect(joinSoftBreaks('a\n\nb')).toBe('a\n\nb')
    for (const s of ['a  \nb', 'a\\\nb', 'a<br>\nb', 'a<br>b']) expect(joinSoftBreaks(s)).toBe('a\nb')
    expect(joinSoftBreaks('- x\n  y\n- z')).toBe('- x y\n- z')
  })

  test('leaves other blocks on their own lines', () => {
    for (const s of ['# T\nb', '- x\n- y', '1. x\n2. y', '- [ ] t\n- [x] u', '|a|b|\n|-|-|\n|1|2|', '```\na\nb\n```\nc', 'a\n---\nb']) {
      expect(joinSoftBreaks(s)).toBe(s)
    }
  })
})

describe('review regressions', () => {
  test('safeUrl rejects javascript: hidden by tabs, newlines or control characters', () => {
    for (const evil of ['java\tscript:alert(1)', 'java\nscript:alert(1)', '\u0001javascript:alert(1)', ' \u0000javascript:alert(1)', 'javascript\u0000:alert(1)', 'JaVaScRiPt:alert(1)']) {
      expect(safeUrl(evil)).toBe('#')
    }
    // A tab can't appear in a link destination, so this is plain text, not a link.
    const html = renderMarkdown('[x](java\tscript:alert(1))')
    expect(html).not.toContain('href')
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

describe('gfm', () => {
  const r = (s: string) => renderMarkdown(s).trim()
  test('setext headings, indented code, hard breaks', () => {
    expect(r('Title\n===')).toBe('<h1 data-anchor="title">Title</h1>')
    expect(r('Sub\n---')).toBe('<h2 data-anchor="sub">Sub</h2>')
    expect(r('    code')).toBe('<pre><code>code\n</code></pre>')
    expect(r('a  \nb')).toBe('<p>a<br />\nb</p>')
    expect(r('a\\\nb')).toBe('<p>a<br />\nb</p>')
  })
  test('reference links and links with parentheses', () => {
    expect(r('[x][ref]\n\n[ref]: https://a.b "T"')).toBe('<p><a href="https://a.b" title="T" target="_blank" rel="noopener noreferrer nofollow">x</a></p>')
    expect(r('[w](https://en.wikipedia.org/wiki/Foo_(bar))')).toContain('href="https://en.wikipedia.org/wiki/Foo_(bar)"')
  })
  test('extended autolinks', () => {
    expect(r('see www.example.com/a.')).toContain('href="http://www.example.com/a"')
    expect(r('mail a.b@example.com')).toContain('href="mailto:a.b@example.com"')
    expect(r('`www.example.com`')).not.toContain('href')
  })
  test('task lists, strikethrough, <mark> highlights (no == syntax, as on GitHub)', () => {
    expect(r('- [x] done\n- [ ] todo')).toContain('<input type="checkbox" checked="" disabled="" data-line="0" /> done')
    expect(r('~one~ ~~two~~ ~~~three~~~')).toBe('<p><del>one</del> <del>two</del> ~~~three~~~</p>')
    expect(r('<mark>hl</mark> and ==not== a == b')).toBe('<p><mark>hl</mark> and ==not== a == b</p>')
  })
  test('tables: escaped pipes, short rows, end at a blank line or new block', () => {
    const html = r('| a | b |\n| - | - |\n| `x\\|y` |\nrow\n> quote')
    expect(html).toContain('<td><code>x|y</code></td>\n<td></td>')
    expect(html).toContain('<td>row</td>')
    expect(html).toContain('<blockquote>')
    expect(r('a | b\n-- | --')).toContain('<th>a</th>')
    expect(r('no table\n---')).toContain('<h2')
  })
  test('footnotes and alerts', () => {
    const html = r('Text[^n].\n\n[^n]: The note.')
    expect(html).toContain('<sup class="footnote-ref"><a href="#fn-1" data-anchor="fnref-1">1</a></sup>')
    expect(html).toContain('<li data-anchor="fn-1">\n<p>The note. <a href="#fnref-1"')
    expect(r('> [!WARNING]\n> Careful')).toBe('<div class="markdown-alert markdown-alert-warning">\n<p class="markdown-alert-title">Warning</p>\n<p>Careful</p>\n</div>')
  })
  test('allowed raw HTML survives, rebuilt', () => {
    expect(r('<details><summary>More</summary>\n\nHidden\n\n</details>')).toBe('<details><summary>More</summary>\n<p>Hidden</p>\n</details>')
    expect(r('H<sub>2</sub>O and <kbd>Ctrl</kbd>')).toBe('<p>H<sub>2</sub>O and <kbd>Ctrl</kbd></p>')
    expect(r('<div align="center" class="x">hi</div>')).toBe('<div align="center">hi</div>')
    expect(r('a <script>alert(1)</script> b')).toBe('<p>a alert(1) b</p>')
  })
  test('entities', () => {
    expect(r('&copy; &amp; &#35; &nope;')).toBe('<p>© &amp; # &amp;nope;</p>')
  })
})

