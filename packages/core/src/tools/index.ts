import type { Editor } from '../editor/Editor'
import { ArrowTool, BoxCreateTool, DrawTool } from './create'
import { SelectTool } from './select'
import { CommentTool, EraserTool, HandTool, LaserTool } from './simple'
import type { Tool } from './types'

export type ToolId =
  | 'select' | 'hand' | 'rect' | 'ellipse' | 'diamond' | 'triangle' | 'hexagon' | 'cylinder'
  | 'arrow' | 'line' | 'draw' | 'highlighter' | 'text' | 'sticky' | 'doc' | 'frame' | 'node'
  | 'eraser' | 'laser' | 'comment'
  | (string & {})

export function createTools(editor: Editor): Record<string, Tool> {
  const tools: Tool[] = [
    new SelectTool(editor),
    new HandTool(),
    ...(['rect', 'ellipse', 'diamond', 'triangle', 'hexagon', 'cylinder'] as const).map((t) => new BoxCreateTool(editor, t, t)),
    new BoxCreateTool(editor, 'text', 'text', { editOnCreate: true }),
    new BoxCreateTool(editor, 'sticky', 'sticky', { editOnCreate: true }),
    new BoxCreateTool(editor, 'doc', 'doc', { editOnCreate: true }),
    new BoxCreateTool(editor, 'frame', 'frame', { extraProps: () => ({ name: `Frame ${editor.getPageShapes().filter((s) => s.type === 'frame').length + 1}` }) }),
    new BoxCreateTool(editor, 'node', 'node', { editOnCreate: true, extraProps: () => ({ icon: editor.nextStyles.peek().icon ?? 'server' }) }),
    new ArrowTool(editor, 'arrow'),
    new ArrowTool(editor, 'line', true),
    new DrawTool(editor, 'draw'),
    new DrawTool(editor, 'highlighter', true),
    new EraserTool(editor),
    new LaserTool(editor),
    new CommentTool(editor),
  ]
  return Object.fromEntries(tools.map((t) => [t.id, t]))
}

export type { Tool }
export { BoxCreateTool, ArrowTool, DrawTool, SelectTool }
