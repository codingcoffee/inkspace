/**
 * Live descriptions of tool calls while the model is still writing them.
 * Tool inputs stream as JSON fragments; `parsePartialJson` reads whatever is
 * there so far, and `describeToolInput` turns it into short lines a person can
 * follow ("Creating a sticky “Ship it”", "Rewriting the doc “Plan” · 1,204 chars").
 */

/**
 * Parse a JSON prefix: unfinished strings, arrays and objects are closed, and a
 * dangling key or partial literal is dropped. Returns undefined if nothing
 * usable has arrived yet.
 */
export function parsePartialJson(src: string): unknown {
  const stack: string[] = []
  let inString = false
  let escaped = false
  // Index just after the last point where the prefix can be cut and closed cleanly.
  let lastSafe = 0
  let safeStack: string[] = []
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!
    if (inString) {
      if (escaped) escaped = false
      else if (c === '\\') escaped = true
      else if (c === '"') inString = false
      continue
    }
    if (c === '"') inString = true
    else if (c === '{' || c === '[') stack.push(c === '{' ? '}' : ']')
    else if (c === '}' || c === ']') stack.pop()
    else if (c === ',') {
      lastSafe = i
      safeStack = stack.slice()
      continue
    } else continue
    if (!inString) {
      lastSafe = i + 1
      safeStack = stack.slice()
    }
  }
  const attempts: string[] = []
  if (inString) {
    // Close the open string (drop a trailing lone backslash or partial \u escape).
    const body = src.replace(/\\(?:u[0-9a-fA-F]{0,3})?$/, '')
    attempts.push(body + '"' + stack.slice().reverse().join(''))
  }
  attempts.push(src + stack.slice().reverse().join(''))
  attempts.push(src.slice(0, lastSafe) + safeStack.slice().reverse().join(''))
  for (const a of attempts) {
    try {
      return JSON.parse(a)
    } catch {
      // A dangling key ("text": ) or partial literal; try the next cut.
    }
  }
  return undefined
}

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown) => (typeof v === 'string' ? v : '')

/** First words of some markdown, for quoting in a step line. */
export function snippet(text: string, max = 40): string {
  const plain = text
    .replace(/<\/?mark>/gi, '')
    .replace(/^[ \t]*(?:#{1,6}|[-*+]|\d+[.)]|>)[ \t]+/gm, '')
    .replace(/[*_`~]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  return plain.length > max ? plain.slice(0, max - 1).trimEnd() + '…' : plain
}

const count = (n: number, one: string, many = one + 's') => `${n.toLocaleString()} ${n === 1 ? one : many}`

/**
 * Lines describing a (possibly partial) tool input. `name` resolves a shape id
 * to a readable label ("the doc “Plan”"); temporary ids ($db) and unknown ids
 * come back as undefined.
 */
export function describeToolInput(tool: string, input: unknown, name: (id: string) => string | undefined = () => undefined): string[] {
  if (!isObj(input)) return []
  const ref = (id: unknown) => {
    const s = str(id)
    if (!s) return 'a shape'
    return name(s) ?? (s.startsWith('$') ? s.slice(1) : 'a shape')
  }
  switch (tool) {
    case 'apply_ops': {
      const ops = (Array.isArray(input.ops) ? input.ops : []).filter(isObj)
      // Temporary ids name the shapes this batch creates: "$api" reads as “API gateway”.
      const made = new Map<string, string>()
      for (const op of ops) {
        const shape = op.op === 'create' && isObj(op.shape) ? op.shape : null
        const label = shape ? snippet(str(shape.text), 24) : ''
        if (shape && str(shape.id) && label) made.set(str(shape.id), `“${label}”`)
      }
      const refIn = (id: unknown) => made.get(str(id)) ?? ref(id)
      const lines = ops.map((op) => describeOp(op, refIn))
      return groupRepeats(lines.filter(Boolean))
    }
    case 'read_canvas': {
      const ids = Array.isArray(input.ids) ? input.ids : []
      if (ids.length) return [ids.length <= 3 ? `Reading ${ids.map(ref).join(', ')}` : `Reading ${count(ids.length, 'shape')}`]
      const scope = str(input.scope)
      return scope ? [scope === 'page' ? 'Reading the whole page' : scope === 'selection' ? 'Reading the selection' : 'Reading what is in view'] : []
    }
    case 'write_doc':
      return [input.id ? `Rewriting ${ref(input.id)}` : 'Opening a new doc']
    case 'import_mermaid': {
      const src = str(input.source)
      if (!src) return []
      const lines = src.split('\n').filter((l) => l.trim())
      const edges = lines.filter((l) => /--|==|-\./.test(l)).length
      const head = lines[0]?.trim() ?? ''
      return [`Mermaid ${/^(flowchart|graph)\b/.test(head) ? head : 'diagram'} · ${count(lines.length, 'line')}${edges ? `, ${count(edges, 'connection')}` : ''}`]
    }
    default:
      return []
  }
}

function describeOp(op: Obj, ref: (id: unknown) => string): string {
  const quoted = (t: unknown) => {
    const s = snippet(str(t))
    return s ? ` “${s}”` : ''
  }
  const ids = (v: unknown) => {
    const list = Array.isArray(v) ? v : []
    return list.length <= 2 ? list.map(ref).join(' and ') || 'shapes' : count(list.length, 'shape')
  }
  switch (op.op) {
    case 'create': {
      const shape = isObj(op.shape) ? op.shape : {}
      const type = str(shape.type) || 'shape'
      return `Creating ${/^[aeiou]/.test(type) ? 'an' : 'a'} ${type}${quoted(shape.text)}`
    }
    case 'update':
      return `Updating ${ref(op.id)}`
    case 'delete':
      return `Deleting ${ids(op.ids)}`
    case 'connect':
      return `Connecting ${ref(op.from)} → ${ref(op.to)}${op.label ? ` (“${snippet(str(op.label), 24)}”)` : ''}`
    case 'setText': {
      const text = str(op.text)
      return `Rewriting ${ref(op.id)}${text ? ` · ${count(text.length, 'char')}` : ''}`
    }
    case 'highlight': {
      const quotes = (Array.isArray(op.quotes) ? op.quotes : []).filter((q): q is string => typeof q === 'string' && !!snippet(q))
      if (op.remove) return `Removing highlights in ${ref(op.id)}`
      const what = quotes.length === 1 ? `“${snippet(quotes[0]!)}”` : quotes.length ? count(quotes.length, 'passage') : ''
      return `Highlighting ${what ? `${what} in ` : ''}${ref(op.id)}`
    }
    case 'mark': {
      const style = str(op.style) || 'highlight'
      const verb = style === 'circle' ? 'Circling' : style === 'underline' ? 'Underlining' : style === 'strike' ? 'Striking through' : 'Marking'
      if (op.quote) return `${verb} “${snippet(str(op.quote))}” in ${ref(op.shape)}`
      return `${verb} ${ids(op.ids)}`
    }
    case 'move':
      return `Moving ${ids(op.ids)}`
    case 'group':
      return `Grouping ${ids(op.ids)}`
    case 'ungroup':
      return `Ungrouping ${ref(op.id)}`
    case 'reorder':
      return `Bringing ${ids(op.ids)} to the ${str(op.to) || 'front'}`
    case 'layout':
      return `Laying out ${Array.isArray(op.ids) ? count(op.ids.length, 'shape') : 'the page'}${op.algorithm ? ` (${str(op.algorithm)})` : ''}`
    case 'comment':
      return `Commenting${quoted(op.body)}`
    case 'reply':
      return `Replying${quoted(op.body)}`
    case 'resolve':
      return op.resolved === false ? 'Reopening a comment' : 'Resolving a comment'
    case 'createPage':
      return `Adding the page${quoted(op.name)}`
    default:
      // Includes an op name still being written ("cre…").
      return ''
  }
}

/** Collapse runs of identical lines: "Creating a rect" ×3. */
function groupRepeats(lines: string[]): string[] {
  const out: string[] = []
  let last = ''
  let n = 0
  const flush = () => {
    if (n) out.push(n > 1 ? `${last} ×${n}` : last)
  }
  for (const l of lines) {
    if (l === last) n++
    else {
      flush()
      last = l
      n = 1
    }
  }
  flush()
  return out
}
