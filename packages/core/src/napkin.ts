import { Editor, type EditorOptions } from './editor/Editor'

export interface NapkinOptions extends Omit<EditorOptions, 'container'> {}

export interface NapkinInstance {
  editor: Editor
  destroy(): void
}

/** Mount a napkin canvas into an element. */
export function createNapkin(container: HTMLElement, options: NapkinOptions = {}): NapkinInstance {
  const editor = new Editor({ ...options, container })
  return {
    editor,
    destroy() {
      editor.destroy()
    },
  }
}
