import { describe, expect, test } from 'bun:test'
import { describeToolInput, parsePartialJson } from '../src/ai/progress'

describe('parsePartialJson', () => {
  test('reads every prefix of a tool input without throwing', () => {
    const full = JSON.stringify({ ops: [{ op: 'create', shape: { type: 'sticky', text: 'Ship "it" \\ now\nüñí' } }, { op: 'setText', id: 'shape:a', text: 'x'.repeat(30) }] })
    for (let i = 0; i <= full.length; i++) parsePartialJson(full.slice(0, i))
    expect(parsePartialJson(full)).toEqual(JSON.parse(full))
  })

  test('closes open strings, arrays and objects; drops dangling keys', () => {
    expect(parsePartialJson('{"ops":[{"op":"create","shape":{"type":"sti')).toEqual({ ops: [{ op: 'create', shape: { type: 'sti' } }] })
    expect(parsePartialJson('{"ops":[{"op":"setText","id":"a","text":')).toEqual({ ops: [{ op: 'setText', id: 'a' }] })
    expect(parsePartialJson('{"ops":[{"op":"move","dx":12')).toEqual({ ops: [{ op: 'move', dx: 12 }] })
    expect(parsePartialJson('{"source":"graph TD\\')).toEqual({ source: 'graph TD' })
    expect(parsePartialJson('')).toBeUndefined()
  })
})

describe('describeToolInput', () => {
  const name = (id: string) => (id === 'shape:doc' ? 'the doc “Plan”' : undefined)

  test('one line per op, quoting text and naming shapes', () => {
    const lines = describeToolInput('apply_ops', {
      ops: [
        { op: 'create', shape: { id: '$api', type: 'rect', text: '**API** gateway' } },
        { op: 'create', shape: { type: 'ellipse' } },
        { op: 'connect', from: '$api', to: 'shape:doc', label: 'reads' },
        { op: 'setText', id: 'shape:doc', text: 'hello world' },
        { op: 'highlight', id: 'shape:doc', quotes: ['the key point'] },
        { op: 'layout', ids: ['$a', '$b', '$c'], algorithm: 'layered' },
      ],
    }, name)
    expect(lines).toEqual([
      'Creating a rect “API gateway”',
      'Creating an ellipse',
      'Connecting “API gateway” → the doc “Plan” (“reads”)',
      'Rewriting the doc “Plan” · 11 chars',
      'Highlighting “the key point” in the doc “Plan”',
      'Laying out 3 shapes (layered)',
    ])
  })

  test('groups repeats and handles partial input', () => {
    expect(describeToolInput('apply_ops', { ops: [{ op: 'create', shape: { type: 'rect' } }, { op: 'create', shape: { type: 'rect' } }, { op: 'cre' }] })).toEqual(['Creating a rect ×2'])
    expect(describeToolInput('apply_ops', { ops: [{}] })).toEqual([])
    expect(describeToolInput('read_canvas', { scope: 'page' })).toEqual(['Reading the whole page'])
    expect(describeToolInput('read_canvas', { ids: ['shape:doc'] }, name)).toEqual(['Reading the doc “Plan”'])
    expect(describeToolInput('import_mermaid', { source: 'flowchart LR\n  a --> b\n  b --> c' })).toEqual(['Mermaid flowchart LR · 3 lines, 2 connections'])
    expect(describeToolInput('apply_ops', undefined)).toEqual([])
  })
})
