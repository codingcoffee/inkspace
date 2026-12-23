/**
 * Markdown → safe HTML, GitHub Flavored (see gfm.ts for the parser).
 *
 * Raw HTML goes through an allowlist (sanitize.ts) and every URL through
 * safeUrl, so the output is safe to assign to innerHTML.
 */
import { parseInlineOnly, parseMarkdown, renderHtml, renderInlineHtml, type HtmlOptions } from './gfm'
import { sanitizeHtml } from './sanitize'


const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ESC[c]!)

/** Allow http(s), mailto, relative URLs and inline raster images; everything else becomes '#'. */
export function safeUrl(url: string, kind: 'link' | 'image' = 'link'): string {
  // Browsers drop tabs/newlines anywhere and control characters or spaces at the ends
  // before parsing a URL ("java\tscript:" runs as "javascript:"), so judge the URL
  // exactly as the browser will see it.
  const u = url.replace(/[\t\n\r]/g, '').replace(/^[\u0000-\u0020]+|[\u0000-\u0020]+$/g, '')
  if (/[\u0000-\u001f\u007f]/.test(u)) return '#'
  if (/^(https?:|mailto:)/i.test(u)) return u
  if (kind === 'image' && /^data:image\/(png|jpe?g|gif|webp|avif);/i.test(u)) return u
  if (/^(\/|\.\/|\.\.\/|#)/.test(u) && !u.startsWith('//')) return u
  if (!/^[a-z][a-z0-9+.-]*:/i.test(u) && !u.startsWith('//')) return u
  return '#'
}

export interface RenderOptions {
  /** Render checkboxes as interactive (no `disabled`). */
  interactiveTasks?: boolean
  /** Keep single line breaks, as GitHub does in comments (docs join them, as in .md files). */
  breaks?: boolean
}

const LINK_ATTRS = ' target="_blank" rel="noopener noreferrer nofollow"'
const url = (u: string, kind: 'link' | 'image') => safeUrl(u, kind)
const sanitize = (html: string) => sanitizeHtml(html, { url, linkAttrs: LINK_ATTRS })

const htmlOptions = (opts: RenderOptions): HtmlOptions => ({
  sanitize,
  url,
  linkAttrs: LINK_ATTRS,
  imageAttrs: ' loading="lazy" draggable="false"',
  interactiveTasks: opts.interactiveTasks,
  breaks: opts.breaks,
  taskLines: true,
  anchors: true,
})

/**
 * Render GitHub Flavored Markdown to HTML that is safe to assign to innerHTML.
 * Task checkboxes carry `data-line` (0-based source line) so the UI can toggle
 * the source; headings and footnotes carry `data-anchor` for in-doc links.
 */
export function renderMarkdown(src: string, opts: RenderOptions = {}): string {
  return renderHtml(parseMarkdown(src), htmlOptions(opts))
}

/** Inline markdown only (no block structure). */
export function renderInline(src: string): string {
  return renderInlineHtml(parseInlineOnly(src), htmlOptions({}))
}

/** Toggle the task checkbox on a given source line. */
export function toggleTask(src: string, line: number): string {
  const lines = src.split('\n')
  const l = lines[line]
  if (l === undefined) return src
  // Tasks may sit inside blockquotes (`> - [ ] …`, nested `> > …`).
  lines[line] = l.replace(/^((?:\s{0,3}>\s?)*\s*(?:[-*+]|\d+[.)])\s+)\[([ xX])\]/, (_m, pre: string, mark: string) => `${pre}[${mark === ' ' ? 'x' : ' '}]`)
  return lines.join('\n')
}

/** Plain text (markers stripped), for SVG export and search. */
export function markdownToPlain(src: string): string {
  return src
    .replace(/^```.*$/gm, '')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/^(\s*)(?:[-*+]|\d+[.)])\s+\[([ xX])\]\s+/gm, (_m, s: string, x: string) => `${s}${x === ' ' ? '☐' : '☑'} `)
    .replace(/^(\s*)[-*+]\s+/gm, '$1• ')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<\/?mark>/gi, '')
    .replace(/(\*\*|__|~~)(.+?)\1/g, '$2')
    .replace(/(?<![\w*])([*_])(?!\s)(.+?)(?<!\s)\1(?![\w*])/g, '$2')
    .replace(/`([^`]+)`/g, '$1')
}
