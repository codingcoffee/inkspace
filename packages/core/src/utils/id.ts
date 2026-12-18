const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz'

/** Random, URL-safe id. 12 chars of base36 ≈ 62 bits of entropy. */
export function uid(size = 12): string {
  const bytes = new Uint8Array(size)
  crypto.getRandomValues(bytes)
  let out = ''
  for (let i = 0; i < size; i++) out += ALPHABET[bytes[i]! % 36]
  return out
}

export const shapeId = () => `shape:${uid()}`
export const pageId = () => `page:${uid()}`
export const threadId = () => `thread:${uid()}`
export const messageId = () => `msg:${uid()}`
