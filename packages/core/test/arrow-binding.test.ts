import { describe, expect, test } from 'bun:test'
import { bindTerminal } from '../src/geometry/shape-geometry'
import { applyOps, InkspaceStore, routeArrow } from '../src/model'
import type { AnyShape, Terminal } from '../src/model/schema'

// A tall doc with a box to its right, like a note pointing at a paragraph.
function board(rotation = 0) {
  const store = new InkspaceStore()
  const { ids } = applyOps(store, [
    { op: 'create', shape: { id: '$doc', type: 'rect', x: 0, y: 0, w: 400, h: 1000, rotation } },
    { op: 'create', shape: { id: '$box', type: 'rect', x: 600, y: 100, w: 100, h: 100 } },
    { op: 'connect', from: '$box', to: '$doc', id: '$a' },
  ])
  const doc = store.getShape(ids.$doc!)!
  const arrow = store.getShape(ids.$a!)!
  const route = (end: Terminal, props: Record<string, unknown> = {}) =>
    routeArrow({ ...arrow, props: { ...arrow.props, end, ...props } } as AnyShape, store)
  const drop = (x: number, y: number, exact = false) => bindTerminal(doc, { x, y }, { snap: 12, centre: 24, exact })
  return { doc, route, drop }
}

describe('arrow ends attach where they are dropped', () => {
  test('near an edge: pinned to that spot', () => {
    const { route, drop } = board()
    for (const y of [40, 300, 900]) {
      for (const x of [395, 406]) {
        const { end } = route(drop(x, y))
        expect(Math.hypot(end.x - 400, end.y - y)).toBeCloseTo(6, 1)
      }
    }
  })

  test('on the far edge: still pinned there', () => {
    const { route, drop } = board()
    expect(route(drop(3, 700)).end).toEqual({ x: 0, y: 700 })
  })

  test('inside: aims at the spot; at the centre: automatic', () => {
    const { doc, route, drop } = board()
    expect(drop(200, 800)).toEqual({ shapeId: doc.id, anchor: { x: 0.5, y: 0.8 } })
    expect(route(drop(200, 800)).end.y).toBeGreaterThan(route(drop(200, 500)).end.y)
    expect(drop(210, 490)).toEqual({ shapeId: doc.id })
  })

  test('exact: ends inside the shape, right at the spot', () => {
    const { route, drop } = board()
    for (const props of [{}, { route: 'elbow' }, { route: 'curve', bend: 40 }, { route: 'curve', points: [{ x: 500, y: 500 }] }]) {
      for (const [x, y] of [[300, 250], [200, 500]] as const) {
        const { end } = route(drop(x, y, true), props)
        expect(end.x).toBeCloseTo(x)
        expect(end.y).toBeCloseTo(y)
      }
    }
    // Near an edge it still pins.
    expect(drop(395, 300, true)).toEqual(drop(395, 300))
  })

  test('on a rotated shape', () => {
    const { route, drop } = board(Math.PI / 2)
    // Rotated about (200, 500), the doc covers x -300..700, y 300..700.
    const { end } = route(drop(500, 304))
    expect(Math.hypot(end.x - 500, end.y - 300)).toBeCloseTo(6, 1)
  })

  test('elbow arrows use the spot too', () => {
    const { route, drop } = board()
    const elbow = { route: 'elbow', bend: 0 }
    const side = route(drop(400, 800), elbow)
    expect(side.end).toEqual({ x: 406, y: 800 })
    expect(side.endDir.x).toBeCloseTo(-1)
    const inside = route(drop(300, 250), elbow)
    expect(inside.end).toEqual({ x: 406, y: 250 })
    const bottom = route(drop(300, 1000), elbow)
    expect(bottom.end).toEqual({ x: 300, y: 1006 })
    expect(bottom.endDir.y).toBeCloseTo(-1)
  })
})

describe('waypoints', () => {
  const points = [{ x: 100, y: -50 }, { x: 300, y: 80 }]
  const make = (props: Record<string, unknown>) => {
    const store = new InkspaceStore()
    const res = applyOps(store, [{ op: 'create', shape: { id: '$a', type: 'arrow', props: { start: { x: 0, y: 0 }, end: { x: 400, y: 0 }, points, ...props } } }])
    expect(res.errors).toEqual([])
    return { store, id: res.ids.$a! }
  }
  const near = (pts: { x: number; y: number }[], p: { x: number; y: number }) => Math.min(...pts.map((q) => Math.hypot(p.x - q.x, p.y - q.y)))

  test('every route passes through them in order', () => {
    for (const route of ['straight', 'curve', 'elbow']) {
      const { store, id } = make({ route })
      const r = routeArrow(store.getShape(id)!, store)
      for (const p of points) expect(near(r.samples, p)).toBeLessThan(0.01)
      expect(r.samples[0]).toEqual({ x: 0, y: 0 })
      expect(r.samples.at(-1)!.x).toBeCloseTo(400)
      if (route === 'elbow') r.samples.slice(1).forEach((p, i) => expect(Math.min(Math.abs(p.x - r.samples[i]!.x), Math.abs(p.y - r.samples[i]!.y))).toBeCloseTo(0))
    }
  })

  test('repeated points do not break the route', () => {
    for (const route of ['straight', 'curve', 'elbow']) {
      const { store, id } = make({ route, points: [{ x: 0, y: 0 }, { x: 400, y: 0 }, { x: 400, y: 0 }] })
      const r = routeArrow(store.getShape(id)!, store)
      for (const p of [...r.samples, r.mid, r.startDir, r.endDir]) expect(Number.isFinite(p.x + p.y)).toBe(true)
    }
  })

  test('they move with the arrow, and with both shapes it connects', () => {
    const { store, id } = make({})
    applyOps(store, [{ op: 'move', ids: [id], dx: 10, dy: 5 }])
    expect(store.getShape(id)!.props.points).toEqual([{ x: 110, y: -45 }, { x: 310, y: 85 }])

    const { ids } = applyOps(store, [
      { op: 'create', shape: { id: '$a', type: 'rect', x: 0, y: 0, w: 50, h: 50 } },
      { op: 'create', shape: { id: '$b', type: 'rect', x: 300, y: 0, w: 50, h: 50 } },
      { op: 'connect', from: '$a', to: '$b', id: '$c', props: { points: [{ x: 150, y: 100 }] } },
    ])
    applyOps(store, [{ op: 'move', ids: [ids.$a!], dx: 10, dy: 0 }])
    expect(store.getShape(ids.$c!)!.props.points).toEqual([{ x: 150, y: 100 }])
    applyOps(store, [{ op: 'move', ids: [ids.$a!, ids.$b!], dx: 10, dy: 0 }])
    expect(store.getShape(ids.$c!)!.props.points).toEqual([{ x: 160, y: 100 }])
  })
})
