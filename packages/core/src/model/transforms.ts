/**
 * Deterministic canvas transforms (no model needed). "Map it" turns a markdown
 * outline (headings, nested lists, paragraphs) into a connected mind map.
 */
import { markdownToPlain } from '../markdown/render'
import type { Op } from './ops'

export interface OutlineNode {
  text: string
  children: OutlineNode[]
}

const MAX_NODES = 80
const MAX_LABEL = 80

/** Parse a markdown document into a tree: headings nest by level, list items by indent. */
export function outlineFromMarkdown(md: string, fallbackTitle = 'Ideas'): OutlineNode {
  const root: OutlineNode = { text: '', children: [] }
  // Stack of [depth, node]; headings occupy depths 1-6, list items 10 + indent.
  const stack: [number, OutlineNode][] = [[0, root]]
  let count = 0
  let inFence = false
  const push = (depth: number, text: string) => {
    const label = clip(markdownToPlain(text).replace(/\s+/g, ' ').trim())
    if (!label || count >= MAX_NODES) return
    while (stack.length > 1 && stack[stack.length - 1]![0] >= depth) stack.pop()
    const node: OutlineNode = { text: label, children: [] }
    stack[stack.length - 1]![1].children.push(node)
    stack.push([depth, node])
    count++
  }
  for (const line of md.replace(/\r\n?/g, '\n').split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence
      continue
    }
    if (inFence || !line.trim() || /^\s*([-*_])(\s*\1){2,}\s*$/.test(line) || /^\s*\|/.test(line)) continue
    const heading = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line)
    if (heading) {
      push(heading[1]!.length, heading[2]!)
      continue
    }
    const item = /^(\s*)(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.+)$/.exec(line)
    if (item) {
      push(10 + item[1]!.replace(/\t/g, '  ').length / 2, item[2]!)
      continue
    }
    // A paragraph line: a leaf under the current heading (not under list items).
    while (stack.length > 1 && stack[stack.length - 1]![0] >= 10) stack.pop()
    for (const sentence of line.trim().split(/(?<=[.!?])\s+(?=[A-Z])/)) push(9, sentence)
  }
  // A single top-level node is the title; otherwise invent one.
  if (root.children.length === 1) return root.children[0]!
  root.text = fallbackTitle
  return root
}

function clip(s: string) {
  return s.length > MAX_LABEL ? `${s.slice(0, MAX_LABEL - 1).trimEnd()}…` : s
}

/** Ops that draw an outline as a mind map with its root at (x, y). */
export function mindmapOps(tree: OutlineNode, at: { x: number; y: number }, opts: { colors?: string[] } = {}): Op[] {
  const colors = opts.colors ?? ['blue', 'violet', 'green', 'orange', 'red', 'yellow']
  const ops: Op[] = []
  const ids: string[] = []
  let n = 0
  const walk = (node: OutlineNode, depth: number, branch: number, parent: string | null) => {
    const id = `$m${n++}`
    ids.push(id)
    const color = depth === 0 ? 'black' : colors[branch % colors.length]!
    ops.push({
      op: 'create',
      shape: {
        id,
        type: depth === 0 ? 'ellipse' : 'rect',
        text: depth === 0 ? `**${node.text}**` : node.text,
        props: { color, fill: depth <= 1 ? 'semi' : 'none', size: depth === 0 ? 'l' : depth === 1 ? 'm' : 's', align: 'middle' },
      } as never,
    })
    if (parent) ops.push({ op: 'connect', from: parent, to: id, props: { color, endHead: 'none' } })
    node.children.forEach((c, i) => walk(c, depth + 1, depth === 0 ? i : branch, id))
  }
  walk(tree, 0, 0, null)
  ops.push({ op: 'layout', ids, algorithm: 'mindmap', x: at.x, y: at.y })
  return ops
}

/** The outline for one or more shapes' markdown (several shapes become branches of one root). */
export function outlineFromTexts(texts: string[], title = 'Ideas'): OutlineNode | null {
  const trees = texts.filter((t) => t.trim()).map((t) => outlineFromMarkdown(t, ''))
  if (!trees.length) return null
  if (trees.length === 1) return trees[0]!.text ? trees[0]! : { ...trees[0]!, text: title }
  return { text: title, children: trees.map((t) => (t.text ? t : { text: t.children[0]?.text ?? '…', children: t.children.slice(1) })) }
}
