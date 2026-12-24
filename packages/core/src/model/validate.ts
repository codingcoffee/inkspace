/**
 * A small JSON Schema validator covering the subset inkspace uses:
 * type, enum, const, properties, required, additionalProperties, items,
 * min/maxItems, minimum/maximum, maxLength, pattern, anyOf, oneOf, $ref (#/$defs).
 */

export interface JSONSchema {
  type?: string | string[]
  description?: string
  enum?: unknown[]
  const?: unknown
  properties?: Record<string, JSONSchema>
  required?: string[]
  additionalProperties?: boolean | JSONSchema
  items?: JSONSchema
  minItems?: number
  maxItems?: number
  minimum?: number
  maximum?: number
  maxLength?: number
  pattern?: string
  anyOf?: JSONSchema[]
  oneOf?: JSONSchema[]
  $ref?: string
  $defs?: Record<string, JSONSchema>
  default?: unknown
  [key: string]: unknown
}

export interface ValidationError {
  path: string
  message: string
}

function typeOf(v: unknown): string {
  if (v === null) return 'null'
  if (Array.isArray(v)) return 'array'
  if (typeof v === 'number') return Number.isInteger(v) ? 'integer' : 'number'
  return typeof v
}

function matchesType(v: unknown, t: string): boolean {
  const actual = typeOf(v)
  if (t === 'number') return actual === 'number' || actual === 'integer'
  return actual === t
}

const patternCache = new Map<string, RegExp>()

export function validate(value: unknown, schema: JSONSchema, root: JSONSchema = schema, path = ''): ValidationError[] {
  const errors: ValidationError[] = []
  const fail = (message: string) => errors.push({ path: path || '/', message })

  if (schema.$ref) {
    const name = schema.$ref.replace(/^#\/\$defs\//, '')
    const target = root.$defs?.[name]
    if (!target) return [{ path, message: `unknown $ref ${schema.$ref}` }]
    return validate(value, target, root, path)
  }

  if (schema.anyOf || schema.oneOf) {
    const options = (schema.anyOf ?? schema.oneOf)!
    let best: ValidationError[] | null = null
    for (const option of options) {
      const errs = validate(value, option, root, path)
      if (errs.length === 0) return []
      if (!best || errs.length < best.length) best = errs
    }
    return best ?? [{ path, message: 'no matching schema' }]
  }

  if (schema.type) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type]
    if (!types.some((t) => matchesType(value, t))) {
      fail(`expected ${types.join(' | ')}, got ${typeOf(value)}`)
      return errors
    }
  }
  if (schema.const !== undefined && value !== schema.const) fail(`expected ${JSON.stringify(schema.const)}`)
  if (schema.enum && !schema.enum.includes(value)) fail(`expected one of ${schema.enum.map((v) => JSON.stringify(v)).join(', ')}`)

  if (typeof value === 'number') {
    if (!Number.isFinite(value)) fail('must be a finite number')
    if (schema.minimum !== undefined && value < schema.minimum) fail(`must be >= ${schema.minimum}`)
    if (schema.maximum !== undefined && value > schema.maximum) fail(`must be <= ${schema.maximum}`)
  }
  if (typeof value === 'string') {
    if (schema.maxLength !== undefined && value.length > schema.maxLength) fail(`longer than ${schema.maxLength}`)
    if (schema.pattern) {
      let re = patternCache.get(schema.pattern)
      if (!re) patternCache.set(schema.pattern, (re = new RegExp(schema.pattern)))
      if (!re.test(value)) fail(`does not match ${schema.pattern}`)
    }
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) fail(`needs at least ${schema.minItems} items`)
    if (schema.maxItems !== undefined && value.length > schema.maxItems) fail(`at most ${schema.maxItems} items`)
    if (schema.items) value.forEach((item, i) => errors.push(...validate(item, schema.items!, root, `${path}/${i}`)))
  }
  if (typeOf(value) === 'object') {
    const obj = value as Record<string, unknown>
    for (const key of schema.required ?? []) if (obj[key] === undefined) errors.push({ path: `${path}/${key}`, message: 'is required' })
    for (const [key, v] of Object.entries(obj)) {
      if (v === undefined) continue
      const sub = schema.properties?.[key]
      if (sub) errors.push(...validate(v, sub, root, `${path}/${key}`))
      else if (schema.additionalProperties === false) errors.push({ path: `${path}/${key}`, message: 'unknown property' })
      else if (typeof schema.additionalProperties === 'object') errors.push(...validate(v, schema.additionalProperties, root, `${path}/${key}`))
    }
  }
  return errors
}

export class ValidationFailed extends Error {
  constructor(public errors: ValidationError[]) {
    super(errors.map((e) => `${e.path}: ${e.message}`).join('; '))
    this.name = 'ValidationFailed'
  }
}

export function assertValid(value: unknown, schema: JSONSchema): void {
  const errors = validate(value, schema)
  if (errors.length) throw new ValidationFailed(errors)
}
