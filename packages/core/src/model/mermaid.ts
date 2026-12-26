/**
 * Mermaid flowchart interop. Agents know Mermaid well, so inkspace can import a
 * flowchart into real, editable shapes (auto-laid-out) and export a page back.
 *
 * Supported: `flowchart|graph` with direction, node shapes [], (), ([]), (()),
 * {}, {{}}, [()], >], quoted labels, edges --> --- -.-> ==> --o --x with
 * |labels| or `-- text -->`, chains, `&` groups, subgraphs, and `%%` comments.
 */
import { unionBoxes } from '../geometry/box'
import { shapeBounds } from '../geometry/shape-geometry'
import type { LayoutDirection } from '../layout'
import { indexBetween } from '../utils/fractional'
import { applyOps, type Op } from './ops'
import type { AnyShape, Terminal } from './schema'
import type { InkspaceStore } from './store'

export interface MermaidNode {
  id: string
  label: string
  type: 'rect' | 'ellipse' | 'diamond' | 'hexagon' | 'cylinder'
}
export interface MermaidEdge {
  from: string
  to: string
  label: string
  dashed: boolean
  thick: boolean
  head: 'arrow' | 'none' | 'dot' | 'bar'
  bidirectional: boolean
}
export interface MermaidSubgraph {
  id: string
  title: string
  nodes: string[]
}
export interface MermaidGraph {
  direction: LayoutDirection
  nodes: Map<string, MermaidNode>
  edges: MermaidEdge[]
  subgraphs: MermaidSubgraph[]
}

const SHAPES: [open: string, close: string, type: MermaidNode['type']][] = [
  ['(((', ')))', 'ellipse'],
  ['((', '))', 'ellipse'],
  ['([', '])', 'ellipse'],
  ['[(', ')]', 'cylinder'],
  ['[[', ']]', 'rect'],
  ['{{', '}}', 'hexagon'],
  ['[', ']', 'rect'],
  ['(', ')', 'rect'],
  ['{', '}', 'diamond'],
  ['>', ']', 'rect'],
]

const ID_RE = /^[A-Za-z0-9_\u00C0-\uFFFF]+(?:[.:][A-Za-z0-9_\u00C0-\uFFFF]+)*/
// The label can't start or end with whitespace. Saying so keeps matching linear:
// with `\s+(.+?)\s+` a line of spaces took cubic time (seconds for a few thousand).
const EDGE_TEXT_RE = /^(<?)(--|==|-\.)\s+(\S(?:.*?\S)?)\s+(-{2,}>|-{3,}|={2,}>|={3,}|\.->|\.-|-{2,}o|-{2,}x)/
const EDGE_RE = /^(<?)(-{2,}>|-{3,}|={2,}>|={3,}|-\.+->|-\.+-|-{2,}o|-{2,}x|~~~)/

export function isMermaid(text: string): boolean {
  return /^\s*(%%[^\n]*\n\s*)*(flowchart|graph)\s+(TD|TB|BT|LR|RL)\b/.test(text)
}

const unquote = (s: string) => {
  const t = s.trim()
  return (t.startsWith('"') && t.endsWith('"') ? t.slice(1, -1) : t).replace(/#quot;/g, '"').replace(/<br\s*\/?>/gi, '\n')
}

export function parseMermaid(source: string): MermaidGraph {
  const graph: MermaidGraph = { direction: 'TB', nodes: new Map(), edges: [], subgraphs: [] }
  const stack: MermaidSubgraph[] = []
  const lines = source
    .split('\n')
    .map((l) => l.replace(/%%.*$/, '').trim())
    .flatMap((l) => l.split(/;\s*/))
    .map((l) => l.trim())
    .filter(Boolean)

  const touch = (id: string, label?: string, type?: MermaidNode['type']) => {
    let n = graph.nodes.get(id)
    if (!n) graph.nodes.set(id, (n = { id, label: id, type: 'rect' }))
    if (label !== undefined) n.label = label
    if (type) n.type = type
    const sg = stack.at(-1)
    if (sg && !sg.nodes.includes(id) && !graph.subgraphs.some((g) => g !== sg && g.id === id)) {
      // A node belongs to the innermost subgraph where it is first mentioned.
      if (!graph.subgraphs.some((g) => g.nodes.includes(id))) sg.nodes.push(id)
    }
    return n
  }

  for (const line of lines) {
    const header = /^(flowchart|graph)\s+(TD|TB|BT|LR|RL)\b/i.exec(line)
    if (header) {
      const d = header[2]!.toUpperCase()
      graph.direction = (d === 'TD' ? 'TB' : d) as LayoutDirection
      continue
    }
    if (/^(classDef|class|style|linkStyle|click|direction)\b/.test(line)) continue
    const sub = /^subgraph\s+(.*)$/.exec(line)
    if (sub) {
      const rest = sub[1]!.trim()
      const m = /^([A-Za-z0-9_]+)\s*\[(.*)\]$/.exec(rest)
      const id = m ? m[1]! : rest.replace(/\s+/g, '_')
      const sg: MermaidSubgraph = { id: `sg_${id}`, title: unquote(m ? m[2]! : rest), nodes: [] }
      graph.subgraphs.push(sg)
      stack.push(sg)
      continue
    }
    if (line === 'end') {
      stack.pop()
      continue
    }
    parseStatement(line, touch, graph.edges)
  }
  return graph
}

function parseStatement(line: string, touch: (id: string, label?: string, type?: MermaidNode['type']) => MermaidNode, edges: MermaidEdge[]) {
  let rest = line
  const readNode = (): string | null => {
    rest = rest.trimStart()
    const idm = ID_RE.exec(rest)
    if (!idm) return null
    const id = idm[0]
    rest = rest.slice(id.length)
    for (const [open, close, type] of SHAPES) {
      if (!rest.startsWith(open)) continue
      let body = rest.slice(open.length)
      let label: string
      if (body.trimStart().startsWith('"')) {
        const start = body.indexOf('"')
        const endQuote = body.indexOf('"', start + 1)
        label = body.slice(start + 1, endQuote)
        body = body.slice(endQuote + 1)
        const ci = body.indexOf(close)
        rest = ci >= 0 ? body.slice(ci + close.length) : ''
      } else {
        const ci = body.indexOf(close)
        label = ci >= 0 ? body.slice(0, ci) : body
        rest = ci >= 0 ? body.slice(ci + close.length) : ''
      }
      touch(id, unquote(label), type)
      return id
    }
    touch(id)
    return id
  }
  const readGroup = (): string[] => {
    const ids: string[] = []
    for (;;) {
      const id = readNode()
      if (!id) break
      ids.push(id)
      rest = rest.trimStart()
      if (rest.startsWith('&')) rest = rest.slice(1)
      else break
    }
    return ids
  }

  let left = readGroup()
  while (left.length) {
    rest = rest.trimStart()
    let m = EDGE_TEXT_RE.exec(rest)
    let label = ''
    let token: string
    let back = false
    if (m) {
      back = !!m[1]
      label = m[3]!
      token = m[2]! + m[4]!
      rest = rest.slice(m[0].length)
    } else {
      m = EDGE_RE.exec(rest)
      if (!m) break
      back = !!m[1]
      token = m[2]!
      rest = rest.slice(m[0].length).trimStart()
      const lm = /^\|([^|]*)\|/.exec(rest)
      if (lm) {
        label = lm[1]!
        rest = rest.slice(lm[0].length)
      }
    }
    const right = readGroup()
    if (!right.length) break
    const head: MermaidEdge['head'] = token.endsWith('>') ? 'arrow' : token.endsWith('o') ? 'dot' : token.endsWith('x') ? 'bar' : 'none'
    for (const a of left)
      for (const b of right)
        edges.push({
          from: a, to: b, label: unquote(label), head,
          dashed: token.includes('.'), thick: token.startsWith('='), bidirectional: back,
        })
    left = right
  }
}

export interface ImportMermaidOptions {
  origin?: unknown
  pageId?: string
  x?: number
  y?: number
  meta?: Record<string, unknown>
}

/** Turn a Mermaid flowchart into shapes, arrows and frames. Returns created ids. */
export function importMermaid(store: InkspaceStore, source: string, opts: ImportMermaidOptions = {}): { ids: Record<string, string>; created: string[] } {
  const graph = parseMermaid(source)
  const ops: Op[] = []
  for (const n of graph.nodes.values()) ops.push({ op: 'create', shape: { id: `$${n.id}`, type: n.type, text: n.label } })
  for (const e of graph.edges) {
    ops.push({
      op: 'connect', from: `$${e.from}`, to: `$${e.to}`, label: e.label,
      props: { dash: e.dashed ? 'dashed' : 'solid', size: e.thick ? 'l' : 'm', endHead: e.head, startHead: e.bidirectional ? e.head : 'none' },
    })
  }
  ops.push({ op: 'layout', ids: [...graph.nodes.keys()].map((k) => `$${k}`), algorithm: 'layered', direction: graph.direction, x: opts.x, y: opts.y })
  let created: string[] = []
  let ids: Record<string, string> = {}
  store.transact(() => {
    const res = applyOps(store, ops, { origin: opts.origin, pageId: opts.pageId, meta: opts.meta })
    if (!res.ok) throw new Error(`mermaid import failed: ${res.errors.map((e) => e.message).join('; ')}`)
    ids = res.ids
    created = res.created
    // Frames around subgraphs, sized to their (laid-out) members.
    for (const sg of graph.subgraphs) {
      const members = sg.nodes.map((n) => store.getShape(res.ids[`$${n}`]!)).filter(Boolean) as AnyShape[]
      const b = unionBoxes(members.map((m) => shapeBounds(m, store)))
      if (!b) continue
      const pad = 32
      const frame = store.createShape({
        type: 'frame', pageId: members[0]!.pageId, x: b.x - pad, y: b.y - pad - 24, w: b.w + pad * 2, h: b.h + pad * 2 + 24,
        index: indexBelow(store, members), props: { name: sg.title }, meta: opts.meta ?? {},
      })
      store.updateShapes(members.map((m) => [m.id, { parentId: frame.id }]))
      created.push(frame.id)
    }
  }, opts.origin)
  return { ids, created }
}

/** A z-index just below the lowest member, so the frame renders behind its children. */
function indexBelow(store: InkspaceStore, members: AnyShape[]): string {
  const min = members.reduce((m, s) => (s.index < m ? s.index : m), members[0]!.index)
  let prev: string | null = null
  for (const s of store.getPageShapes(members[0]!.pageId)) if (!s.parentId && s.index < min && (prev === null || s.index > prev)) prev = s.index
  return indexBetween(prev, min)
}

const SHAPE_SYNTAX: Record<string, [string, string]> = {
  rect: ['[', ']'],
  ellipse: ['([', '])'],
  diamond: ['{', '}'],
  hexagon: ['{{', '}}'],
  cylinder: ['[(', ')]'],
  triangle: ['[', ']'],
  node: ['[', ']'],
  sticky: ['[', ']'],
  text: ['[', ']'],
  doc: ['[', ']'],
}

const escapeLabel = (s: string) => `"${s.replace(/"/g, '#quot;').replace(/\n/g, '<br/>')}"`

/** Export a page's diagram (labelled shapes + bound arrows + frames) as a Mermaid flowchart. */
export function exportMermaid(store: InkspaceStore, pageId: string, direction: LayoutDirection = 'TB'): string {
  const shapes = store.getPageShapes(pageId)
  const ids = new Map<string, string>()
  let n = 0
  const nodeLine = (s: AnyShape) => {
    const [o, c] = SHAPE_SYNTAX[s.type] ?? ['[', ']']
    const label = s.type === 'doc' ? (s.text.split('\n')[0] ?? '').replace(/^#+\s*/, '') : s.text || (s.type === 'node' ? s.props.icon : s.type)
    return `${ids.get(s.id)}${o}${escapeLabel(label)}${c}`
  }
  for (const s of shapes) if (SHAPE_SYNTAX[s.type]) ids.set(s.id, `n${++n}`)
  const lines = [`flowchart ${direction === 'TB' ? 'TD' : direction}`]
  const emitted = new Set<string>()
  const frames = shapes.filter((s) => s.type === 'frame')
  for (const f of frames) {
    const members = store.getDescendants(f.id).map((id) => store.getShape(id)!).filter((s) => ids.has(s.id))
    if (!members.length) continue
    lines.push(`  subgraph f${++n}[${escapeLabel(f.props.name ?? 'Frame')}]`)
    for (const m of members) {
      lines.push(`    ${nodeLine(m)}`)
      emitted.add(m.id)
    }
    lines.push('  end')
  }
  for (const s of shapes) if (ids.has(s.id) && !emitted.has(s.id)) lines.push(`  ${nodeLine(s)}`)
  for (const s of shapes) {
    if (s.type !== 'arrow') continue
    const a = s.props.start as Terminal
    const b = s.props.end as Terminal
    if (!('shapeId' in a) || !('shapeId' in b)) continue
    const from = ids.get(a.shapeId)
    const to = ids.get(b.shapeId)
    if (!from || !to) continue
    const head = s.props.endHead === 'none' ? '' : '>'
    const body = s.props.dash === 'dashed' || s.props.dash === 'dotted' ? `-.-${head || '-'}` : s.props.size === 'l' || s.props.size === 'xl' ? `==${head || '='}` : `--${head || '-'}`
    lines.push(`  ${from} ${body}${s.text ? `|${escapeLabel(s.text)}|` : ''} ${to}`)
  }
  return lines.join('\n')
}
