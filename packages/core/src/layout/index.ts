/**
 * Automatic layout so agents (and people) can create nodes and edges without
 * picking coordinates. Pure functions over sizes and edges.
 */

export interface LayoutNode {
  id: string
  w: number
  h: number
}
export interface LayoutEdge {
  from: string
  to: string
}
export type LayoutAlgorithm = 'layered' | 'tree' | 'mindmap' | 'grid'
export type LayoutDirection = 'TB' | 'BT' | 'LR' | 'RL'

export interface LayoutOptions {
  algorithm?: LayoutAlgorithm
  direction?: LayoutDirection
  /** Gap between nodes in the same rank. */
  nodeGap?: number
  /** Gap between ranks. */
  rankGap?: number
  /** Top-left of the result. */
  origin?: { x: number; y: number }
}

export type LayoutResult = Map<string, { x: number; y: number }>

export function layout(nodes: LayoutNode[], edges: LayoutEdge[], opts: LayoutOptions = {}): LayoutResult {
  const algorithm = opts.algorithm ?? 'layered'
  const direction = opts.direction ?? (algorithm === 'mindmap' ? 'LR' : 'TB')
  const nodeGap = opts.nodeGap ?? 48
  const rankGap = opts.rankGap ?? 80
  const ids = new Set(nodes.map((n) => n.id))
  const cleanEdges = edges.filter((e) => ids.has(e.from) && ids.has(e.to) && e.from !== e.to)

  // Lay out top-to-bottom with swapped sizes, then transform for other directions.
  const horizontal = direction === 'LR' || direction === 'RL'
  const sized = nodes.map((n) => (horizontal ? { id: n.id, w: n.h, h: n.w } : n))

  let result: LayoutResult
  switch (algorithm) {
    case 'grid':
      return gridLayout(nodes, nodeGap, opts.origin)
    case 'tree':
      result = treeLayout(sized, cleanEdges, nodeGap, rankGap)
      break
    case 'mindmap':
      return mindmapLayout(nodes, cleanEdges, nodeGap, rankGap, opts.origin, horizontal)
    default:
      result = layeredLayout(sized, cleanEdges, nodeGap, rankGap)
  }
  return orient(result, nodes, direction, opts.origin)
}

function orient(res: LayoutResult, nodes: LayoutNode[], direction: LayoutDirection, origin = { x: 0, y: 0 }): LayoutResult {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const out: LayoutResult = new Map()
  for (const [id, p] of res) {
    let { x, y } = p
    if (direction === 'LR' || direction === 'RL') [x, y] = [y, x]
    out.set(id, { x, y })
  }
  if (direction === 'BT' || direction === 'RL') {
    let max = -Infinity
    for (const [id, p] of out) {
      const n = byId.get(id)!
      max = Math.max(max, direction === 'BT' ? p.y + n.h : p.x + n.w)
    }
    for (const [id, p] of out) {
      const n = byId.get(id)!
      if (direction === 'BT') p.y = max - p.y - n.h
      else p.x = max - p.x - n.w
    }
  }
  return normalize(out, origin)
}

function normalize(res: LayoutResult, origin = { x: 0, y: 0 }): LayoutResult {
  let minX = Infinity, minY = Infinity
  for (const p of res.values()) {
    minX = Math.min(minX, p.x)
    minY = Math.min(minY, p.y)
  }
  if (!Number.isFinite(minX)) return res
  for (const p of res.values()) {
    p.x = Math.round(p.x - minX + origin.x)
    p.y = Math.round(p.y - minY + origin.y)
  }
  return res
}

// ---------------------------------------------------------------------------
// Grid
// ---------------------------------------------------------------------------

function gridLayout(nodes: LayoutNode[], gap: number, origin = { x: 0, y: 0 }): LayoutResult {
  const cols = Math.max(1, Math.ceil(Math.sqrt(nodes.length)))
  const out: LayoutResult = new Map()
  const colW: number[] = []
  const rowH: number[] = []
  nodes.forEach((n, i) => {
    const c = i % cols
    const r = Math.floor(i / cols)
    colW[c] = Math.max(colW[c] ?? 0, n.w)
    rowH[r] = Math.max(rowH[r] ?? 0, n.h)
  })
  nodes.forEach((n, i) => {
    const c = i % cols
    const r = Math.floor(i / cols)
    let x = origin.x
    for (let k = 0; k < c; k++) x += colW[k]! + gap
    let y = origin.y
    for (let k = 0; k < r; k++) y += rowH[k]! + gap
    out.set(n.id, { x: x + (colW[c]! - n.w) / 2, y: y + (rowH[r]! - n.h) / 2 })
  })
  return out
}

// ---------------------------------------------------------------------------
// Layered (Sugiyama-style)
// ---------------------------------------------------------------------------

function layeredLayout(nodes: LayoutNode[], edges: LayoutEdge[], nodeGap: number, rankGap: number): LayoutResult {
  const ids = nodes.map((n) => n.id)
  const size = new Map(nodes.map((n) => [n.id, n]))

  // 1. Remove cycles by reversing back edges found in a DFS.
  const out = new Map<string, string[]>(ids.map((id) => [id, []]))
  for (const e of edges) out.get(e.from)!.push(e.to)
  const state = new Map<string, number>()
  const dag: LayoutEdge[] = []
  const dfs = (u: string) => {
    state.set(u, 1)
    for (const v of out.get(u)!) {
      if (state.get(v) === 1) dag.push({ from: v, to: u })
      else {
        dag.push({ from: u, to: v })
        if (!state.has(v)) dfs(v)
      }
    }
    state.set(u, 2)
  }
  const indeg0 = new Map(ids.map((id) => [id, 0]))
  for (const e of edges) indeg0.set(e.to, indeg0.get(e.to)! + 1)
  for (const id of ids) if (indeg0.get(id) === 0 && !state.has(id)) dfs(id)
  for (const id of ids) if (!state.has(id)) dfs(id)

  // 2. Longest-path layering.
  const preds = new Map<string, string[]>(ids.map((id) => [id, []]))
  const succs = new Map<string, string[]>(ids.map((id) => [id, []]))
  for (const e of dag) {
    preds.get(e.to)!.push(e.from)
    succs.get(e.from)!.push(e.to)
  }
  const rank = new Map<string, number>()
  const indeg = new Map(ids.map((id) => [id, preds.get(id)!.length]))
  const queue = ids.filter((id) => indeg.get(id) === 0)
  for (const id of queue) rank.set(id, 0)
  while (queue.length) {
    const u = queue.shift()!
    for (const v of succs.get(u)!) {
      rank.set(v, Math.max(rank.get(v) ?? 0, rank.get(u)! + 1))
      indeg.set(v, indeg.get(v)! - 1)
      if (indeg.get(v) === 0) queue.push(v)
    }
  }
  // Pull sources down next to their first child to shorten edges.
  for (const id of ids) {
    if (preds.get(id)!.length === 0 && succs.get(id)!.length) {
      const minChild = Math.min(...succs.get(id)!.map((s) => rank.get(s)!))
      rank.set(id, Math.max(0, minChild - 1))
    }
  }

  // 3. Dummy nodes for edges spanning several ranks (ordering only).
  type L = { id: string; dummy: boolean }
  const layers: L[][] = []
  const put = (id: string, r: number, dummy: boolean) => (layers[r] ??= []).push({ id, dummy })
  for (const id of ids) put(id, rank.get(id)!, false)
  const up = new Map<string, string[]>()
  const down = new Map<string, string[]>()
  const link = (a: string, b: string) => {
    ;(down.get(a) ?? down.set(a, []).get(a)!).push(b)
    ;(up.get(b) ?? up.set(b, []).get(b)!).push(a)
  }
  let dummyCount = 0
  for (const e of dag) {
    const ra = rank.get(e.from)!
    const rb = rank.get(e.to)!
    let prev = e.from
    for (let r = ra + 1; r < rb; r++) {
      const d = `__dummy${dummyCount++}`
      put(d, r, true)
      link(prev, d)
      prev = d
    }
    link(prev, e.to)
  }
  for (let r = 0; r < layers.length; r++) layers[r] ??= []

  // 4. Crossing reduction by barycenter sweeps.
  const pos = new Map<string, number>()
  const reindex = () => layers.forEach((l) => l.forEach((n, i) => pos.set(n.id, i)))
  reindex()
  const bary = (id: string, neighbors: Map<string, string[]>) => {
    const ns = neighbors.get(id)
    if (!ns?.length) return pos.get(id)!
    return ns.reduce((s, n) => s + pos.get(n)!, 0) / ns.length
  }
  for (let iter = 0; iter < 12; iter++) {
    const downward = iter % 2 === 0
    const order = downward ? layers.map((_, i) => i).slice(1) : layers.map((_, i) => i).reverse().slice(1)
    for (const r of order) {
      const nb = downward ? up : down
      const b = new Map(layers[r]!.map((n) => [n.id, bary(n.id, nb)]))
      layers[r]!.sort((a, c) => b.get(a.id)! - b.get(c.id)!)
      layers[r]!.forEach((n, i) => pos.set(n.id, i))
    }
  }

  // 5. Coordinates: ranks stacked vertically, nodes pulled towards neighbours.
  const width = (n: L) => (n.dummy ? 0 : size.get(n.id)!.w)
  const height = (n: L) => (n.dummy ? 0 : size.get(n.id)!.h)
  const x = new Map<string, number>()
  for (const layer of layers) {
    let cx = 0
    for (const n of layer) {
      x.set(n.id, cx + width(n) / 2)
      cx += width(n) + (n.dummy ? nodeGap / 2 : nodeGap)
    }
  }
  const center = (id: string) => x.get(id)!
  const resolve = (layer: L[]) => {
    // Keep order and min spacing, then shift the layer so its mean stays put.
    for (let i = 1; i < layer.length; i++) {
      const a = layer[i - 1]!
      const b = layer[i]!
      const min = center(a.id) + width(a) / 2 + (a.dummy || b.dummy ? nodeGap / 2 : nodeGap) + width(b) / 2
      if (center(b.id) < min) x.set(b.id, min)
    }
  }
  for (let iter = 0; iter < 8; iter++) {
    const downward = iter % 2 === 0
    const rs = layers.map((_, i) => i)
    if (!downward) rs.reverse()
    for (const r of rs) {
      const nb = downward ? up : down
      const layer = layers[r]!
      for (const n of layer) {
        const ns = nb.get(n.id)
        if (ns?.length) {
          const sorted = ns.map(center).sort((a, b) => a - b)
          const m = sorted.length % 2 ? sorted[(sorted.length - 1) / 2]! : (sorted[sorted.length / 2 - 1]! + sorted[sorted.length / 2]!) / 2
          x.set(n.id, (center(n.id) + m * 3) / 4)
        }
      }
      resolve(layer)
    }
  }

  const result: LayoutResult = new Map()
  let y = 0
  for (const layer of layers) {
    const lh = Math.max(0, ...layer.map(height))
    for (const n of layer) {
      if (n.dummy) continue
      const s = size.get(n.id)!
      result.set(n.id, { x: center(n.id) - s.w / 2, y: y + (lh - s.h) / 2 })
    }
    y += lh + rankGap
  }
  return result
}

// ---------------------------------------------------------------------------
// Tree / mind map
// ---------------------------------------------------------------------------

function forest(nodes: LayoutNode[], edges: LayoutEdge[]) {
  const children = new Map<string, string[]>(nodes.map((n) => [n.id, []]))
  const parent = new Map<string, string>()
  const isAncestor = (candidate: string, of: string) => {
    for (let p: string | undefined = of; p !== undefined; p = parent.get(p)) if (p === candidate) return true
    return false
  }
  for (const e of edges) {
    // Each node keeps its first parent; edges that would close a cycle are skipped.
    if (parent.has(e.to) || isAncestor(e.to, e.from)) continue
    parent.set(e.to, e.from)
    children.get(e.from)!.push(e.to)
  }
  const hasParent = new Set(parent.keys())
  const roots = nodes.filter((n) => !hasParent.has(n.id)).map((n) => n.id)
  // Any node unreachable from a root (pure cycles) becomes a root as well.
  const seen = new Set<string>()
  const mark = (id: string) => {
    if (seen.has(id)) return
    seen.add(id)
    children.get(id)!.forEach(mark)
  }
  roots.forEach(mark)
  for (const n of nodes) if (!seen.has(n.id)) {
    roots.push(n.id)
    mark(n.id)
  }
  return { children, roots }
}

function treeLayout(nodes: LayoutNode[], edges: LayoutEdge[], nodeGap: number, rankGap: number): LayoutResult {
  const size = new Map(nodes.map((n) => [n.id, n]))
  const { children, roots } = forest(nodes, edges)
  const depthH: number[] = []
  const depthOf = new Map<string, number>()
  const visited = new Set<string>()
  const measureDepth = (id: string, d: number) => {
    if (visited.has(id)) return
    visited.add(id)
    depthOf.set(id, d)
    depthH[d] = Math.max(depthH[d] ?? 0, size.get(id)!.h)
    children.get(id)!.forEach((c) => measureDepth(c, d + 1))
  }
  roots.forEach((r) => measureDepth(r, 0))
  const depthY: number[] = []
  depthH.reduce((y, h, i) => ((depthY[i] = y), y + h + rankGap), 0)

  const result: LayoutResult = new Map()
  let cursor = 0
  const placed = new Set<string>()
  const place = (id: string): { left: number; right: number; center: number } => {
    placed.add(id)
    const s = size.get(id)!
    const kids = children.get(id)!.filter((k) => !placed.has(k))
    let center: number
    let left: number
    let right: number
    if (!kids.length) {
      left = cursor
      right = cursor + s.w
      center = cursor + s.w / 2
      cursor = right + nodeGap
    } else {
      const spans = kids.map(place)
      left = spans[0]!.left
      right = spans.at(-1)!.right
      center = (spans[0]!.center + spans.at(-1)!.center) / 2
      if (center - s.w / 2 < left) left = center - s.w / 2
      if (center + s.w / 2 > right) {
        right = center + s.w / 2
        cursor = Math.max(cursor, right + nodeGap)
      }
    }
    const d = depthOf.get(id)!
    result.set(id, { x: center - s.w / 2, y: depthY[d]! + (depthH[d]! - s.h) / 2 })
    return { left, right, center }
  }
  for (const r of roots) {
    place(r)
    cursor += nodeGap
  }
  return result
}

function mindmapLayout(nodes: LayoutNode[], edges: LayoutEdge[], nodeGap: number, rankGap: number, origin = { x: 0, y: 0 }, horizontal = true): LayoutResult {
  const { children, roots } = forest(nodes, edges)
  const size = new Map(nodes.map((n) => [n.id, n]))
  const result: LayoutResult = new Map()
  const vgap = nodeGap / 2
  // Height of a subtree when laid out to one side.
  const extent = (id: string): number => {
    const kids = children.get(id)!
    const own = horizontal ? size.get(id)!.h : size.get(id)!.w
    if (!kids.length) return own
    return Math.max(own, kids.reduce((s, k) => s + extent(k), 0) + vgap * (kids.length - 1))
  }
  const placeSide = (id: string, ax: number, cy: number, dir: 1 | -1) => {
    const s = size.get(id)!
    const along = horizontal ? s.w : s.h
    const across = horizontal ? s.h : s.w
    const a = dir === 1 ? ax : ax - along
    if (horizontal) result.set(id, { x: a, y: cy - across / 2 })
    else result.set(id, { x: cy - across / 2, y: a })
    const kids = children.get(id)!
    let c = cy - (kids.reduce((sum, k) => sum + extent(k), 0) + vgap * (kids.length - 1)) / 2
    for (const k of kids) {
      const e = extent(k)
      placeSide(k, dir === 1 ? ax + along + rankGap : ax - along - rankGap, c + e / 2, dir)
      c += e + vgap
    }
  }
  let offset = 0
  for (const root of roots) {
    const s = size.get(root)!
    const kids = children.get(root)!
    // Alternate children right/left, balancing by subtree extent.
    const right: string[] = []
    const left: string[] = []
    let rh = 0, lh = 0
    for (const k of kids) {
      if (rh <= lh) { right.push(k); rh += extent(k) + vgap }
      else { left.push(k); lh += extent(k) + vgap }
    }
    const along = horizontal ? s.w : s.h
    const across = horizontal ? s.h : s.w
    const cy = offset + Math.max(across, rh, lh) / 2
    if (horizontal) result.set(root, { x: 0, y: cy - across / 2 })
    else result.set(root, { x: cy - across / 2, y: 0 })
    const side = (list: string[], dir: 1 | -1) => {
      let c = cy - (list.reduce((sum, k) => sum + extent(k), 0) + vgap * (list.length - 1)) / 2
      for (const k of list) {
        const e = extent(k)
        placeSide(k, dir === 1 ? along + rankGap : -rankGap, c + e / 2, dir)
        c += e + vgap
      }
    }
    side(right, 1)
    side(left, -1)
    offset += Math.max(across, rh, lh) + rankGap
  }
  return normalize(result, origin)
}
