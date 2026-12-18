import type { Editor, NapkinInstance } from '@napkin/core'
import { getContext, setContext } from 'svelte'

const KEY = Symbol('napkin')

export function setNapkinContext(get: () => NapkinInstance | null) {
  setContext(KEY, get)
}

/** The napkin instance of the enclosing <Napkin> (inside its children). */
export function getNapkin(): NapkinInstance {
  const get = getContext<(() => NapkinInstance | null) | undefined>(KEY)
  const inst = get?.()
  if (!inst) throw new Error('getNapkin() must be called inside <Napkin>')
  return inst
}

export function getEditor(): Editor {
  return getNapkin().editor
}
