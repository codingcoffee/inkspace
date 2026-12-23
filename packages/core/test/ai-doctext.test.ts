import { describe, expect, test } from 'bun:test'
import { docText } from '../src/ai/agent'

describe('docText (streamed write_doc content)', () => {
  test('plain markdown passes through', () => {
    expect(docText('# Title\n\nBody', false)).toBe('# Title\n\nBody')
    expect(docText('\n\n# Title\n\nBody\n\n', true)).toBe('# Title\n\nBody')
  })
  test('unwraps a markdown fence, while streaming and when complete', () => {
    expect(docText('```markdown\n# T\n| a | b |', false)).toBe('# T\n| a | b |')
    expect(docText('```markdown\n# T\nbody\n``', false)).toBe('# T\nbody')
    expect(docText('```md\n# T\nbody\n```\n', true)).toBe('# T\nbody')
  })
  test('keeps code fences that are part of the document', () => {
    expect(docText('# T\n\n```js\nx()\n```', true)).toBe('# T\n\n```js\nx()\n```')
  })
})
