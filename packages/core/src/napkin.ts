import { Editor, type EditorOptions } from './editor/Editor'
import { NapkinUI, type UIOptions } from './ui'

export interface NapkinOptions extends Omit<EditorOptions, 'container'> {
  /** The built-in UI. `false` mounts a bare canvas; an object configures the parts. Default true. */
  ui?: boolean | UIOptions
}

export interface NapkinInstance {
  editor: Editor
  /** The built-in UI, when enabled. */
  ui: NapkinUI | null
  destroy(): void
}

/** Mount a napkin canvas (and, by default, its UI) into an element. */
export function createNapkin(container: HTMLElement, options: NapkinOptions = {}): NapkinInstance {
  const { ui: uiOption = true, ...editorOptions } = options
  const editor = new Editor({ ...editorOptions, container })
  const ui = uiOption ? new NapkinUI(editor, uiOption === true ? {} : uiOption) : null
  return {
    editor,
    ui,
    destroy() {
      ui?.destroy()
      editor.destroy()
    },
  }
}
