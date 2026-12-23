/**
 * Raw HTML in markdown, filtered like GitHub does: an allowlist of tags and
 * attributes, with URLs checked.
 *
 * Nothing is passed through verbatim. Each tag is parsed and rebuilt from its
 * name and allowlisted attributes, whose values are re-escaped; any other tag
 * is dropped (its text stays). Script-like elements are dropped with their
 * content. Text between tags is escaped except for valid character
 * references. So the output only ever contains markup we wrote.
 */
import { CLOSETAG, OPENTAG } from './gfm'

const TAGS = new Set(
  (
    'h1 h2 h3 h4 h5 h6 br b i strong em a pre code img tt div ins del sup sub p ol ul table thead tbody tfoot blockquote ' +
    'dl dt dd kbd q samp var hr ruby rt rp li tr td th s strike summary details caption figure figcaption abbr bdo cite ' +
    'dfn mark small span time wbr u center'
  ).split(' '),
)
const VOID = new Set(['br', 'hr', 'img', 'wbr'])
/** Elements whose content is never shown, even as text. */
const DROP_WITH_CONTENT = new Set(['script', 'style', 'textarea', 'title', 'xmp', 'iframe', 'noembed', 'noframes', 'plaintext', 'noscript', 'template', 'object', 'embed', 'svg', 'math', 'select', 'frameset'])

const GLOBAL_ATTRS = new Set(['title', 'lang', 'dir', 'align', 'abbr'])
const TAG_ATTRS: Record<string, string[]> = {
  a: ['href'],
  img: ['src', 'alt', 'width', 'height'],
  td: ['colspan', 'rowspan', 'valign'],
  th: ['colspan', 'rowspan', 'valign', 'scope'],
  ol: ['start', 'type', 'reversed'],
  li: ['value'],
  details: ['open'],
  time: ['datetime'],
  q: ['cite'],
  blockquote: ['cite'],
  ins: ['cite', 'datetime'],
  del: ['cite', 'datetime'],
  div: ['itemscope', 'itemtype'],
  table: ['width', 'border', 'cellpadding', 'cellspacing'],
}

const reOpen = new RegExp('^' + OPENTAG, 'i')
const reClose = new RegExp('^' + CLOSETAG, 'i')
const reAttr = /([a-zA-Z_:][a-zA-Z0-9:._-]*)(?:\s*=\s*("[^"]*"|'[^']*'|[^"'=<>`\x00-\x20]+))?/g
const reComment = /^<!--[\s\S]*?-->/
const reOtherMarkup = /^<(?:![\s\S]*?>|\?[\s\S]*?\?>)/

const escAttr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const decodeBasic = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|amp|quot|lt|gt|apos);/gi, (m, e: string) => {
    const l = e.toLowerCase()
    if (l === 'amp') return '&'
    if (l === 'quot') return '"'
    if (l === 'lt') return '<'
    if (l === 'gt') return '>'
    if (l === 'apos') return "'"
    const code = l[1] === 'x' ? parseInt(l.slice(2), 16) : parseInt(l.slice(1), 10)
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m
  })

export interface SanitizeOptions {
  /** Check a URL attribute; return '#' to neutralize it. */
  url: (url: string, kind: 'link' | 'image') => string
  /** Extra attributes for `<a href>` (e.g. target, rel). */
  linkAttrs?: string
}

/** Text outside tags: escape markup characters, keep valid character references. */
function escText(s: string): string {
  return s.replace(/&(?!(?:#x[0-9a-f]{1,6}|#\d{1,7}|[a-z][a-z0-9]{1,31});)/gi, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

export function sanitizeHtml(html: string, opts: SanitizeOptions): string {
  let out = ''
  let i = 0
  while (i < html.length) {
    const lt = html.indexOf('<', i)
    if (lt < 0) {
      out += escText(html.slice(i))
      break
    }
    out += escText(html.slice(i, lt))
    const rest = html.slice(lt)
    let m: RegExpExecArray | null
    if ((m = reComment.exec(rest)) || (m = reOtherMarkup.exec(rest))) {
      i = lt + m[0].length // comments, doctypes, CDATA, processing instructions: dropped
    } else if ((m = reClose.exec(rest))) {
      const name = /^<\/([A-Za-z][A-Za-z0-9-]*)/.exec(m[0])![1]!.toLowerCase()
      if (TAGS.has(name) && !VOID.has(name)) out += `</${name}>`
      i = lt + m[0].length
    } else if ((m = reOpen.exec(rest))) {
      const name = /^<([A-Za-z][A-Za-z0-9-]*)/.exec(m[0])![1]!.toLowerCase()
      i = lt + m[0].length
      if (DROP_WITH_CONTENT.has(name)) {
        const end = new RegExp(`</${name}\\s*>`, 'i').exec(html.slice(i))
        i = end ? i + end.index + end[0].length : html.length
        continue
      }
      if (!TAGS.has(name)) continue
      out += `<${name}${attrs(name, m[0], opts)}${VOID.has(name) ? ' /' : ''}>`
    } else {
      out += '&lt;'
      i = lt + 1
    }
  }
  return out
}

function attrs(tag: string, raw: string, opts: SanitizeOptions): string {
  const allowed = TAG_ATTRS[tag] ?? []
  const body = raw.replace(/^<[A-Za-z][A-Za-z0-9-]*/, '').replace(/\/?>$/, '')
  let out = ''
  const seen = new Set<string>()
  reAttr.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = reAttr.exec(body))) {
    const name = m[1]!.toLowerCase()
    if (seen.has(name) || (!GLOBAL_ATTRS.has(name) && !allowed.includes(name))) continue
    seen.add(name)
    let value = m[2] === undefined ? '' : m[2]
    if (value.startsWith('"') || value.startsWith("'")) value = value.slice(1, -1)
    value = decodeBasic(value)
    if (name === 'href') value = opts.url(value, 'link')
    else if (name === 'src') value = opts.url(value, 'image')
    out += m[2] === undefined ? ` ${name}` : ` ${name}="${escAttr(value)}"`
  }
  if (tag === 'a' && seen.has('href') && opts.linkAttrs && !/href="#/.test(out)) out += opts.linkAttrs
  return out
}
