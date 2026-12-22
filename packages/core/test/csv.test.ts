import { expect, test } from 'bun:test'
import { csvToMarkdown } from '../src/editor/clipboard'

test('CSV becomes a Markdown table, with quotes, escaped pipes and ragged rows', () => {
  const csv = 'name,role,notes\r\nAda,"Engineer, lead","says ""hi"""\nBob,ops,a|b\n\nCy\n'
  expect(csvToMarkdown(csv)).toBe(
    ['| name | role | notes |', '| --- | --- | --- |', '| Ada | Engineer, lead | says "hi" |', '| Bob | ops | a\\|b |', '| Cy |  |  |'].join('\n'),
  )
  expect(csvToMarkdown('a\tb\n1\t2', '\t')).toBe('| a | b |\n| --- | --- |\n| 1 | 2 |')
  expect(csvToMarkdown('')).toBe('')
})
