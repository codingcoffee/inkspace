/** Export shapes as a standalone SVG string or a PNG blob. */
import { expandBox, unionBoxes } from '../geometry/box'
import { codeCss, codeReady } from '../markdown/code'
import { BUILTIN_FONTS } from '../shapes/fonts'
import type { Color } from '../model/schema'
import { codePalette, THEMES, type CodePalette, type Theme } from '../shapes/styles'
import type { ExportContext } from '../shapes/types'
import type { Editor } from './Editor'

export interface ExportOptions {
  /** Shapes to export (with descendants). Default: the selection, or the whole page. */
  ids?: string[]
  padding?: number
  /** Draw the theme background. Default true. */
  background?: boolean
  theme?: Theme | string
}

const exportCss = (mono: string, code: CodePalette) => `.inkspace-export-doc h1{font-size:1.6em;margin:.2em 0 .4em}.inkspace-export-doc h2{font-size:1.3em;margin:.6em 0 .3em}.inkspace-export-doc h3{font-size:1.1em;margin:.6em 0 .2em}.inkspace-export-doc p{margin:.4em 0}.inkspace-export-doc ul,.inkspace-export-doc ol{margin:.4em 0;padding-left:1.4em}.inkspace-export-doc code{font-family:${mono};font-size:.9em}.inkspace-export-doc pre{padding:8px 10px;border-radius:6px;color:${code.text};background:${code.bg};overflow:hidden}.inkspace-export-doc table{border-collapse:collapse}.inkspace-export-doc td,.inkspace-export-doc th{border:1px solid rgba(127,127,127,.3);padding:2px 6px}`

export function exportSvg(editor: Editor, opts: ExportOptions = {}): string {
  const theme = typeof opts.theme === 'string' ? (THEMES[opts.theme] ?? editor.theme.peek()) : (opts.theme ?? editor.theme.peek())
  const selected = editor.selectedIds.peek()
  const roots = opts.ids ?? (selected.length ? selected : null)
  let shapes = editor.getPageShapes()
  if (roots) {
    const set = new Set<string>()
    for (const id of roots) {
      set.add(id)
      for (const d of editor.store.getDescendants(id)) set.add(d)
    }
    shapes = shapes.filter((s) => set.has(s.id))
  }
  const bounds = unionBoxes(shapes.map((s) => editor.getShapeBounds(s.id)!).filter(Boolean))
  if (!bounds) return '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>'
  const hasFrames = shapes.some((s) => s.type === 'frame')
  const box = expandBox(bounds, opts.padding ?? 32)
  if (hasFrames) {
    box.y -= 20
    box.h += 20
  }
  let n = 0
  const ctx: ExportContext = {
    theme,
    editor,
    color: (c: Color) => theme.colors[c]?.solid ?? c,
    semi: (c: Color) => theme.colors[c]?.semi ?? c,
    onSolid: (c: Color) => theme.colors[c]?.onSolid ?? '#fff',
    uid: () => `inkspace-export-${++n}`,
  }
  const body: string[] = []
  for (const s of shapes) {
    const util = editor.getUtil(s.type)
    if (!util.toSvg) continue
    const inner = util.toSvg(s, ctx)
    if (!inner) continue
    if (s.type === 'arrow') {
      body.push(`<g>${inner}</g>`)
      continue
    }
    const rot = s.rotation ? ` rotate(${(s.rotation * 180) / Math.PI} ${s.w / 2} ${s.h / 2})` : ''
    body.push(`<g transform="translate(${s.x} ${s.y})${rot}">${inner}</g>`)
  }
  const bg = opts.background === false ? '' : `<rect x="${box.x}" y="${box.y}" width="${box.w}" height="${box.h}" fill="${theme.ui.background}"/>`
  // The built-in fonts travel with the file: an SVG opened elsewhere, or drawn into a canvas
  // for PNG, can't see the page's fonts. Only those in use (they're 30 to 80 KB each).
  const content = body.join('')
  const used = content.includes('<code') ? content + theme.fonts.mono : content
  const font = Object.values(BUILTIN_FONTS).filter((f) => used.includes(f.family)).map((f) => f.css).join('')
  const code = codePalette(theme)
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box.x} ${box.y} ${box.w} ${box.h}" width="${Math.ceil(box.w)}" height="${Math.ceil(box.h)}"><style>${font}${exportCss(theme.fonts.mono, code)}${content.includes('hljs-') ? codeCss('.inkspace-export-doc', (c) => code[c]) : ''}</style>${bg}${content}</svg>`
}

/** exportSvg, once the grammars its code blocks need have loaded (off-screen docs may not have asked yet). */
export async function exportSvgHighlighted(editor: Editor, opts: ExportOptions = {}): Promise<string> {
  const svg = exportSvg(editor, opts)
  if (!svg.includes('class="language-')) return svg
  await codeReady()
  return exportSvg(editor, opts)
}

export async function exportPng(editor: Editor, opts: ExportOptions & { scale?: number } = {}): Promise<Blob> {
  const svg = await exportSvgHighlighted(editor, opts)
  const scale = opts.scale ?? 2
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
  try {
    const img = new Image()
    img.decoding = 'async'
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve()
      img.onerror = () => reject(new Error('Failed to render SVG'))
      img.src = url
    })
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(img.width * scale))
    canvas.height = Math.max(1, Math.round(img.height * scale))
    const g = canvas.getContext('2d')!
    g.scale(scale, scale)
    g.drawImage(img, 0, 0)
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG encoding failed'))), 'image/png'))
  } finally {
    URL.revokeObjectURL(url)
  }
}
