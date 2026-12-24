import type { AnyShape } from '@inkspace/core'
import type { SvelteShapeProps } from './index'

/** Reactive props object for mounted shape components. */
export function createShapeProps<S extends AnyShape>(initial: SvelteShapeProps<S>): SvelteShapeProps<S> {
  const props = $state(initial)
  return props
}
