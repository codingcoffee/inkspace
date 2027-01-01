import { expect, test } from 'bun:test'
import { sharedLaserTrail } from '../src/tools/simple'

const trail = (hz: number, ms = 900) =>
  Array.from({ length: Math.floor((ms * hz) / 1000) }, (_, i) => ({ p: { x: i * (1000 / hz), y: 0 }, t: 5000 + i * (1000 / hz) }))

test('peers get the whole laser trail at any pointer rate, in few points', () => {
  for (const hz of [60, 125, 1000]) {
    const full = trail(hz)
    const shared = sharedLaserTrail(full)
    expect(shared[0]!.x).toBeCloseTo(full[0]!.p.x, 1)
    expect(shared.at(-1)!.x).toBeCloseTo(full.at(-1)!.p.x, 1)
    expect(shared.length).toBeLessThanOrEqual(60)
  }
  expect(sharedLaserTrail([])).toEqual([])
})

test('kept points stay put as the laser moves on', () => {
  const full = trail(1000)
  const before = sharedLaserTrail(full.slice(0, 500)).slice(0, -1)
  expect(sharedLaserTrail(full).slice(0, before.length)).toEqual(before)
})
