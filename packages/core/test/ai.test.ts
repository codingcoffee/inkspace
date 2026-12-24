import { describe, expect, test } from 'bun:test'
import * as Y from 'yjs'
import { AI_TOOLS } from '../src/ai/tools'
import { mockAdapter, type AIStreamEvent } from '../src/ai/adapter'
import { applyOps } from '../src/model/ops'
import { InkspaceStore } from '../src/model/store'
import { mindmapOps, outlineFromMarkdown, outlineFromTexts } from '../src/model/transforms'

describe('outlineFromMarkdown', () => {
  test('headings and nested lists become a tree', () => {
    const t = outlineFromMarkdown(`# Launch plan

## Goals
- Ship **v1**
  - SDK
  - Demo
- Grow

## Risks
Timeline is tight. Scope may creep.

\`\`\`
# not a heading
\`\`\`
---
`)
    expect(t.text).toBe('Launch plan')
    expect(t.children.map((c) => c.text)).toEqual(['Goals', 'Risks'])
    const goals = t.children[0]!
    expect(goals.children.map((c) => c.text)).toEqual(['Ship v1', 'Grow'])
    expect(goals.children[0]!.children.map((c) => c.text)).toEqual(['SDK', 'Demo'])
    expect(t.children[1]!.children.map((c) => c.text)).toEqual(['Timeline is tight.', 'Scope may creep.'])
  })

  test('several roots get a synthetic title; several shapes become branches', () => {
    expect(outlineFromMarkdown('- a\n- b', 'Ideas').text).toBe('Ideas')
    const t = outlineFromTexts(['# One\n- x', 'Two'], 'Board')!
    expect(t.text).toBe('Board')
    expect(t.children.map((c) => c.text)).toEqual(['One', 'Two'])
    expect(outlineFromTexts(['', '  '])).toBeNull()
  })

  test('mindmapOps applies cleanly and connects every node', () => {
    const store = new InkspaceStore(new Y.Doc())
    const page = store.ensureDefaultPage()
    const tree = outlineFromMarkdown('# Root\n- a\n  - a1\n- b')
    const res = applyOps(store, mindmapOps(tree, { x: 100, y: 50 }), { pageId: page })
    expect(res.ok).toBe(true)
    const shapes = store.getPageShapes(page)
    expect(shapes.filter((s) => s.type === 'arrow')).toHaveLength(3)
    expect(shapes.filter((s) => s.type !== 'arrow')).toHaveLength(4)
    expect(Math.min(...shapes.filter((s) => s.type !== 'arrow').map((s) => s.x))).toBe(100)
  })
})

describe('AI tools', () => {
  test('tool definitions are well-formed', () => {
    expect(AI_TOOLS.map((t) => t.name)).toEqual(['apply_ops', 'read_canvas', 'write_doc', 'import_mermaid'])
    for (const t of AI_TOOLS) {
      expect(t.description.length).toBeGreaterThan(40)
      expect((t.input_schema as { type: string }).type).toBe('object')
    }
  })

  test('mock adapter emits valid ops, then finishes after a tool result', async () => {
    const ai = mockAdapter()
    const events: AIStreamEvent[] = []
    for await (const e of ai.stream({ messages: [{ role: 'user', content: 'Plan the product launch roadmap' }] })) events.push(e)
    const final = events.at(-1)!
    expect(final.type).toBe('message')
    const call = (final as Extract<AIStreamEvent, { type: 'message' }>).message.content[0]!
    const store = new InkspaceStore(new Y.Doc())
    const res = applyOps(store, (call.input as { ops: never[] }).ops, { pageId: store.ensureDefaultPage() })
    expect(res.ok).toBe(true)
    const done: AIStreamEvent[] = []
    for await (const e of ai.stream({ messages: [{ role: 'user', content: [{ type: 'tool_result', tool_use_id: String(call.id), content: '{}' }] }] })) done.push(e)
    expect(done.at(-1)).toMatchObject({ type: 'message', stopReason: 'end_turn' })
  })
})
