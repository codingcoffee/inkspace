import { expect, test } from 'bun:test'
import { resolveSocketUrl } from '../src/sync/provider'
test('sync urls resolve relative paths and http schemes', () => {
  expect(resolveSocketUrl('wss://a.com/sync')).toBe('wss://a.com/sync')
  expect(resolveSocketUrl('https://a.com/sync')).toBe('wss://a.com/sync')
  expect(resolveSocketUrl('http://a.com/sync')).toBe('ws://a.com/sync')
  ;(globalThis as any).location = { href: 'https://app.example/board/1' }
  expect(resolveSocketUrl('/sync')).toBe('wss://app.example/sync')
  delete (globalThis as any).location
})
