/**
 * Files attached to an AI prompt. They are turned into ordinary content blocks
 * (image, document, text) in the conversation, so every provider sees them
 * the same way: Claude reads them as-is and the OpenAI-compatible server
 * provider translates them to image_url / file parts.
 *
 * Browser-only (File, canvas).
 */
import type { AIContentBlock } from './adapter'

export type AttachmentKind = 'image' | 'pdf' | 'text'

export interface AIAttachment {
  id: string
  name: string
  kind: AttachmentKind
  /** MIME type of `data` (after any image conversion). */
  mediaType: string
  /** Size of `data` in bytes (decoded). */
  size: number
  /** Base64 for images and PDFs; the decoded text for text files. */
  data: string
  /** Text files over the limit are cut; the model is told. */
  truncated?: boolean
  /** Small preview (data URL) for images, shown in the conversation. */
  thumb?: string
}

export const ATTACHMENT_LIMITS = {
  /** Images are scaled so their long side is at most this (what vision models use anyway). */
  imageMaxSide: 1568,
  /** Images larger than this (bytes) are re-encoded as JPEG. */
  imageMaxBytes: 1_500_000,
  pdfMaxBytes: 10_000_000,
  /** Text files: read at most this many bytes, keep at most textMaxChars characters. */
  textMaxBytes: 2_000_000,
  textMaxChars: 120_000,
  /** All attachments of one message together. */
  totalMaxBytes: 20_000_000,
  maxFiles: 10,
}

const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])
const TEXT_EXTENSIONS = new Set(
  ('txt md markdown mdx csv tsv json jsonl yaml yml toml ini cfg conf env xml html htm css scss less svg ' +
    'js mjs cjs ts tsx jsx vue svelte py rb go rs java kt kts swift c h cc cpp hpp cs php sh bash zsh fish ps1 ' +
    'sql graphql gql proto tf hcl dockerfile makefile mmd mermaid puml plantuml dot gv log diff patch rst adoc tex')
    .split(' '),
)

/** A user-facing reason a file can't be attached. */
export class AttachmentError extends Error {}

const ext = (name: string) => {
  const base = name.toLowerCase().split('/').pop() ?? ''
  if (base === 'dockerfile' || base === 'makefile') return base
  const i = base.lastIndexOf('.')
  return i > 0 ? base.slice(i + 1) : ''
}

const newId = () => `att_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`

/** Read a File into an attachment, converting or rejecting it as needed. */
export async function readAttachment(file: File): Promise<AIAttachment> {
  const type = file.type.toLowerCase()
  const e = ext(file.name)
  if (IMAGE_TYPES.has(type) || ['png', 'jpg', 'jpeg', 'gif', 'webp'].includes(e)) return readImage(file)
  if (type === 'application/pdf' || e === 'pdf') {
    if (file.size > ATTACHMENT_LIMITS.pdfMaxBytes) throw new AttachmentError(`${file.name} is too large (PDFs up to ${mb(ATTACHMENT_LIMITS.pdfMaxBytes)}).`)
    return { id: newId(), name: file.name, kind: 'pdf', mediaType: 'application/pdf', size: file.size, data: await toBase64(file) }
  }
  if (type.startsWith('text/') || TEXT_EXTENSIONS.has(e) || /\+(json|xml)$|\/(json|xml|javascript|x-yaml|yaml|toml|sql)$/.test(type) || (!type && !e)) {
    return readText(file)
  }
  throw new AttachmentError(`Can't read ${file.name}: attach images, PDFs or text files (export documents and spreadsheets as PDF or CSV).`)
}

async function readText(file: File): Promise<AIAttachment> {
  if (file.size > ATTACHMENT_LIMITS.textMaxBytes) throw new AttachmentError(`${file.name} is too large (text files up to ${mb(ATTACHMENT_LIMITS.textMaxBytes)}).`)
  const bytes = new Uint8Array(await file.arrayBuffer())
  // NUL bytes in the first few KB mean it's binary after all.
  if (bytes.subarray(0, 8192).includes(0)) throw new AttachmentError(`${file.name} looks like a binary file, not text.`)
  let text = new TextDecoder().decode(bytes)
  const truncated = text.length > ATTACHMENT_LIMITS.textMaxChars
  if (truncated) text = text.slice(0, ATTACHMENT_LIMITS.textMaxChars)
  return { id: newId(), name: file.name, kind: 'text', mediaType: file.type || 'text/plain', size: bytes.length, data: text, truncated }
}

async function readImage(file: File): Promise<AIAttachment> {
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file)
  } catch {
    throw new AttachmentError(`${file.name} is not an image this browser can read.`)
  }
  const { width, height } = bitmap
  const thumb = thumbnail(bitmap)
  const scale = Math.min(1, ATTACHMENT_LIMITS.imageMaxSide / Math.max(width, height))
  const keep = scale === 1 && file.size <= ATTACHMENT_LIMITS.imageMaxBytes && (file.type === 'image/png' || file.type === 'image/jpeg')
  if (keep) {
    bitmap.close()
    return { id: newId(), name: file.name, kind: 'image', mediaType: file.type, size: file.size, data: await toBase64(file), thumb }
  }
  // Scale down, and convert GIF/WebP to formats every vision API accepts.
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(width * scale))
  canvas.height = Math.max(1, Math.round(height * scale))
  const ctx = canvas.getContext('2d')!
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  let blob = await canvasBlob(canvas, 'image/png')
  if (blob.size > ATTACHMENT_LIMITS.imageMaxBytes) {
    // Photos: JPEG on white (JPEG has no transparency).
    ctx.globalCompositeOperation = 'destination-over'
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    blob = await canvasBlob(canvas, 'image/jpeg', 0.85)
  }
  return { id: newId(), name: file.name, kind: 'image', mediaType: blob.type, size: blob.size, data: await toBase64(blob), thumb }
}

function thumbnail(bitmap: ImageBitmap, side = 120): string {
  const s = Math.min(1, side / Math.max(bitmap.width, bitmap.height))
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(bitmap.width * s))
  c.height = Math.max(1, Math.round(bitmap.height * s))
  const ctx = c.getContext('2d')!
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, c.width, c.height)
  ctx.drawImage(bitmap, 0, 0, c.width, c.height)
  return c.toDataURL('image/jpeg', 0.8)
}

function canvasBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new AttachmentError('Could not convert the image.'))), type, quality))
}

async function toBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(bin)
}

const mb = (n: number) => `${Math.round(n / 1_000_000)} MB`

/** Escape a file name for the <file name="…"> wrapper. */
const attr = (s: string) => s.replace(/[&"<>]/g, (c) => ({ '&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;' })[c]!)

/** The content blocks that carry an attachment to the model. */
export function attachmentBlocks(a: AIAttachment): AIContentBlock[] {
  if (a.kind === 'image') return [{ type: 'image', source: { type: 'base64', media_type: a.mediaType, data: a.data } }]
  if (a.kind === 'pdf') return [{ type: 'document', title: a.name, source: { type: 'base64', media_type: 'application/pdf', data: a.data } }]
  const note = a.truncated ? `\n[truncated: only the first ${ATTACHMENT_LIMITS.textMaxChars} characters are included]` : ''
  return [{ type: 'text', text: `<file name="${attr(a.name)}">\n${a.data}${note}\n</file>` }]
}

/** Total decoded size of a set of attachments. */
export const attachmentsSize = (list: AIAttachment[]) => list.reduce((n, a) => n + a.size, 0)
