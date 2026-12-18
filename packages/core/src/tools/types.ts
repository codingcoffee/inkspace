import type { PointerInfo } from '../editor/input'

export interface Tool {
  id: string
  /** Receive every coalesced pointer event while dragging (freehand). */
  wantsCoalesced?: boolean
  onEnter?(): void
  onExit?(): void
  onPointerDown?(info: PointerInfo): void
  onPointerMove?(info: PointerInfo): void
  onPointerUp?(info: PointerInfo): void
  onDoubleClick?(info: PointerInfo): void
  /** Return true when handled (prevents default shortcuts). */
  onKeyDown?(e: KeyboardEvent): boolean | void
  onKeyUp?(e: KeyboardEvent): void
  /** Abort the current gesture (Escape, second finger, pointercancel). */
  onCancel?(): void
}

/** Distance (screen px) a pointer must travel before a press becomes a drag. */
export const dragThreshold = (info: PointerInfo) => (info.pointerType === 'touch' ? 7 : info.pointerType === 'pen' ? 4 : 3)
