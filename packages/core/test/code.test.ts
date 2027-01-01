import { describe, expect, test } from 'bun:test'
import { codeReady, grammarsFor, highlightCode, highlightHtml, splitHighlighted } from '../src/markdown/code'
import { LANGUAGES } from '../src/markdown/code-languages'
import { renderMarkdown } from '../src/markdown/render'

const text = (html: string) => html.replace(/<[^>]*>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, '&')
const load = (code: string, lang: string) => new Promise<void>((resolve) => void (highlightCode(code, lang, resolve) !== null && resolve()))

describe('code highlighting', () => {
  test('picks only the grammars a block uses', () => {
    expect(grammarsFor('ts', '')).toEqual(['typescript'])
    expect(grammarsFor('JS {1,3}', '')).toEqual(['javascript'])
    expect(grammarsFor('c++', '')).toEqual(['cpp'])
    expect(grammarsFor('tsx', '')).toEqual(['typescript', 'xml'])
    expect(grammarsFor('html', '<p>hi</p>')).toEqual(['xml'])
    expect(grammarsFor('html', '<script>x</script>')).toEqual(['xml', 'javascript'])
    for (const unknown of ['', 'nope', 'constructor', '__proto__']) expect(grammarsFor(unknown, '')).toBeNull()
  })

  test('every language loads', async () => {
    for (const [name, get] of Object.entries(LANGUAGES)) expect([name, typeof (await get()).default]).toEqual([name, 'function'])
  })

  test('is plain until the grammar arrives, then keeps the text and escapes it', async () => {
    const code = 'const a = "<img src=x onerror=alert(1)>" && `x\n${b}\n`'
    expect(highlightCode(code, 'js')).toBeNull()
    await load(code, 'js')
    const html = highlightCode(code, 'js')!
    expect(html).toContain('hljs-keyword')
    expect(html).not.toContain('<img')
    expect(text(html)).toBe(code)
    const lines = splitHighlighted(html)
    expect(lines.map(text)).toEqual(code.split('\n'))
    for (const l of lines) expect(l.split('<span').length).toBe(l.split('</span>').length)
  })

  test('highlights rendered markdown for exports', async () => {
    const html = renderMarkdown('```python\nif a < "b" and \'c\': pass\n```\n\n```nope\nif\n```')
    highlightHtml(html)
    await codeReady()
    const out = highlightHtml(html)
    expect(out).toContain('<span class="hljs-keyword">if</span>')
    expect(out).toContain('<code class="language-nope">if\n</code>')
    expect(text(out)).toBe(text(html).replace(/&#39;/g, "'"))
  })
})
