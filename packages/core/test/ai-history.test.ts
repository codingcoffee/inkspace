import { describe, expect, test } from 'bun:test'
import { attachmentBlocks, type AIAttachment } from '../src/ai/attachments'
import { conversationTitle, memoryConversationStore, type Conversation } from '../src/ai/history'

const att = (over: Partial<AIAttachment>): AIAttachment => ({ id: 'a', name: 'f', kind: 'text', mediaType: 'text/plain', size: 1, data: '', ...over })

describe('attachmentBlocks', () => {
  test('images and PDFs become base64 blocks', () => {
    expect(attachmentBlocks(att({ kind: 'image', mediaType: 'image/png', data: 'AAA' }))).toEqual([{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAA' } }])
    expect(attachmentBlocks(att({ kind: 'pdf', name: 'a.pdf', mediaType: 'application/pdf', data: 'BBB' }))).toEqual([
      { type: 'document', title: 'a.pdf', source: { type: 'base64', media_type: 'application/pdf', data: 'BBB' } },
    ])
  })
  test('text files are wrapped with an escaped name and a truncation note', () => {
    const [b] = attachmentBlocks(att({ name: 'a"<b>.md', data: '# hi', truncated: true }))
    expect(b!.text).toStartWith('<file name="a&quot;&lt;b&gt;.md">\n# hi\n[truncated')
    expect(b!.text).toEndWith('</file>')
  })
})

describe('conversation history', () => {
  const conv = (id: string, docId: string, updatedAt: number): Conversation => ({ id, docId, title: id, createdAt: 0, updatedAt, messages: [], transcript: [] })

  test('lists per board, newest first; get returns a copy; delete removes', async () => {
    const store = memoryConversationStore()
    await store.put(conv('a', 'board1', 1))
    await store.put(conv('b', 'board1', 3))
    await store.put(conv('c', 'board2', 2))
    expect((await store.list('board1')).map((c) => c.id)).toEqual(['b', 'a'])
    const got = (await store.get('a'))!
    got.title = 'changed'
    expect((await store.get('a'))!.title).toBe('a')
    await store.delete('b')
    expect((await store.list('board1')).map((c) => c.id)).toEqual(['a'])
  })

  test('titles come from the first prompt, or the files', () => {
    expect(conversationTitle('  Draw   the\nsystem ')).toBe('Draw the system')
    expect(conversationTitle('x'.repeat(100))).toHaveLength(64)
    expect(conversationTitle('Make a **plan** with\n- `api`\n- [db](https://x.io)')).toBe('Make a plan with api db')
    expect(conversationTitle('# Title\n> quote snake_case_name')).toBe('Title quote snake_case_name')
    expect(conversationTitle('', [{ name: 'a.png' }, { name: 'b.pdf' }])).toBe('a.png, b.pdf')
    expect(conversationTitle('')).toBe('New conversation')
  })
})
