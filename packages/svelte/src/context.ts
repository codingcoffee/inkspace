import type { Editor, InkspaceInstance } from '@inkspace/core'
import { getContext, setContext } from 'svelte'

const KEY = Symbol('inkspace')

export function setInkspaceContext(get: () => InkspaceInstance | null) {
  setContext(KEY, get)
}

/** The inkspace instance of the enclosing <Inkspace> (inside its children). */
export function getInkspace(): InkspaceInstance {
  const get = getContext<(() => InkspaceInstance | null) | undefined>(KEY)
  const inst = get?.()
  if (!inst) throw new Error('getInkspace() must be called inside <Inkspace>')
  return inst
}

export function getEditor(): Editor {
  return getInkspace().editor
}
