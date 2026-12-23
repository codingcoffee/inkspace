import { expect, test } from 'bun:test'
import { plainQuote } from '../src/editor/text-locate'

test('plainQuote strips markdown down to the visible words', () => {
  expect(plainQuote('**Version 0.1** (16 Dec)')).toBe('Version 0.1 (16 Dec)')
  expect(plainQuote('- Fix the [login](https://x.io) bug\n- Update `pricing`')).toBe('Fix the login bug Update pricing')
  expect(plainQuote('## Purpose')).toBe('Purpose')
  expect(plainQuote('an *important*   <mark>claim</mark>')).toBe('an important claim')
  expect(plainQuote('keep snake_case_name')).toBe('keep snake_case_name')
})
