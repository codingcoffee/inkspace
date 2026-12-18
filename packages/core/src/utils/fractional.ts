/**
 * Fractional indexing: string keys that sort lexicographically (plain `<`)
 * and always leave room for another key between any two neighbours. Used for
 * z-order so concurrent reorders from different peers never collide.
 *
 * A key is an integer part followed by an optional fraction:
 *   - The integer part's head character encodes its length: 'a'..'z' are
 *     non-negative integers with 1..26 base62 digits, 'A'..'Z' are negative
 *     integers with 26..1 digits. Appending only bumps the integer, so keys
 *     grow logarithmically.
 *   - The fraction is a base62 string that never ends in '0', so a key exists
 *     between any two distinct keys.
 */
const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
const BASE = DIGITS.length
const ZERO = DIGITS[0]!
const SMALLEST_INT = 'A' + ZERO.repeat(26)

function digit(ch: string | undefined): number {
  if (ch === undefined) return 0
  const d = DIGITS.indexOf(ch)
  if (d < 0) throw new Error(`Invalid index character "${ch}"`)
  return d
}

function intLength(head: string): number {
  if (head >= 'a' && head <= 'z') return head.charCodeAt(0) - 97 + 2
  if (head >= 'A' && head <= 'Z') return 90 - head.charCodeAt(0) + 2
  throw new Error(`Invalid index head "${head}"`)
}

function split(key: string): [int: string, frac: string] {
  const n = intLength(key[0]!)
  if (n > key.length) throw new Error(`Invalid index key "${key}"`)
  return [key.slice(0, n), key.slice(n)]
}

/** Midpoint between two fractions (b === null means 1). */
function midpoint(a: string, b: string | null): string {
  if (b !== null) {
    let n = 0
    while (n < b.length && (a[n] ?? ZERO) === b[n]) n++
    if (n > 0) return b.slice(0, n) + midpoint(a.slice(n), b.slice(n))
  }
  const da = digit(a[0])
  const db = b === null ? BASE : digit(b[0])
  if (db - da > 1) return DIGITS[Math.floor((da + db) / 2)]!
  if (b !== null && b.length > 1) return b[0]!
  return DIGITS[da]! + midpoint(a.slice(1), null)
}

function incrementInt(int: string): string | null {
  const head = int[0]!
  const digits = int.slice(1).split('')
  for (let i = digits.length - 1; i >= 0; i--) {
    const d = digit(digits[i]) + 1
    if (d < BASE) {
      digits[i] = DIGITS[d]!
      return head + digits.join('')
    }
    digits[i] = ZERO
  }
  // Overflow: move to the next head (one more digit when positive, one less when negative).
  if (head === 'Z') return 'a' + ZERO
  if (head === 'z') return null
  const next = String.fromCharCode(head.charCodeAt(0) + 1)
  return next + ZERO.repeat(intLength(next) - 1)
}

function decrementInt(int: string): string | null {
  const head = int[0]!
  const digits = int.slice(1).split('')
  for (let i = digits.length - 1; i >= 0; i--) {
    const d = digit(digits[i]) - 1
    if (d >= 0) {
      digits[i] = DIGITS[d]!
      return head + digits.join('')
    }
    digits[i] = DIGITS[BASE - 1]!
  }
  if (head === 'a') return 'Z' + DIGITS[BASE - 1]
  if (head === 'A') return null
  const prev = String.fromCharCode(head.charCodeAt(0) - 1)
  return prev + DIGITS[BASE - 1]!.repeat(intLength(prev) - 1)
}

export function validateIndex(key: string): void {
  const [int, frac] = split(key)
  for (const ch of int.slice(1) + frac) digit(ch)
  if (frac.endsWith(ZERO)) throw new Error(`Invalid index key "${key}"`)
}

export function isValidIndex(key: string): boolean {
  try {
    validateIndex(key)
    return true
  } catch {
    return false
  }
}

/** A key strictly between `a` and `b`. `null` means open-ended on that side. */
export function indexBetween(a: string | null, b: string | null): string {
  if (a !== null) validateIndex(a)
  if (b !== null) validateIndex(b)
  if (a !== null && b !== null && a >= b) throw new Error(`indexBetween: ${a} >= ${b}`)
  if (a === null) {
    if (b === null) return 'a' + ZERO
    const [ib, fb] = split(b)
    if (ib === SMALLEST_INT) return ib + midpoint('', fb)
    if (fb) return ib
    return decrementInt(ib) ?? ib + midpoint('', fb)
  }
  if (b === null) {
    const [ia, fa] = split(a)
    return incrementInt(ia) ?? ia + midpoint(fa, null)
  }
  const [ia, fa] = split(a)
  const [ib, fb] = split(b)
  if (ia === ib) return ia + midpoint(fa, fb)
  const i = incrementInt(ia)
  if (i !== null && i < b) return i
  return ia + midpoint(fa, null)
}

/** `n` keys strictly between `a` and `b`, in order. */
export function indicesBetween(a: string | null, b: string | null, n: number): string[] {
  if (n <= 0) return []
  if (n === 1) return [indexBetween(a, b)]
  if (b === null) {
    const out: string[] = []
    let prev = a
    for (let i = 0; i < n; i++) out.push((prev = indexBetween(prev, null)))
    return out
  }
  if (a === null) {
    const out: string[] = []
    let next: string = b
    for (let i = 0; i < n; i++) out.push((next = indexBetween(null, next)))
    return out.reverse()
  }
  const mid = Math.floor(n / 2)
  const c = indexBetween(a, b)
  return [...indicesBetween(a, c, mid), c, ...indicesBetween(c, b, n - mid - 1)]
}

export const compareIndex = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
