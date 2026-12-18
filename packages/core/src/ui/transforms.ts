/** UI glue for deterministic transforms ("Map it"). */
import type { Editor } from '../editor/Editor'
import { unionBoxes } from '../geometry/box'
import { applyOps } from '../model/ops'
import { mindmapOps, outlineFromTexts } from '../model/transforms'

const TEXT_TYPES = new Set(['doc', 'sticky', 'text', 'rect', 'ellipse', 'diamond', 'triangle', 'hexagon', 'cylinder', 'node'])

export function canMapIt(editor: Editor, ids: string[]) {
  return ids.some((id) => {
    const s = editor.getShape(id)
    return !!s && TEXT_TYPES.has(s.type) && !!s.text?.trim()
  })
}

/** Turn the shapes' markdown into a mind map placed to their right. Returns the new ids. */
export function mapIt(editor: Editor, ids: string[]): string[] {
  const shapes = ids.map((id) => editor.getShape(id)).filter((s) => !!s && TEXT_TYPES.has(s.type) && s.text?.trim())
  const tree = outlineFromTexts(shapes.map((s) => s!.text!))
  if (!tree || !shapes.length) return []
  const box = unionBoxes(shapes.map((s) => editor.getShapeBounds(s!.id)!).filter(Boolean))!
  // Layout positions the map's top-left corner here.
  const ops = mindmapOps(tree, { x: box.x + box.w + 160, y: box.y })
  const res = applyOps(editor.store, ops, {
    origin: editor.origin,
    pageId: editor.pageId.peek(),
    meta: { source: { transform: 'map-it', from: shapes.map((s) => s!.id) } },
  })
  if (!res.ok) return []
  editor.undoManager.stopCapturing()
  editor.select(res.created.filter((id) => editor.getShape(id)?.type !== 'arrow'))
  editor.zoomToSelection()
  return res.created
}
