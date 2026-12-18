import type { AnyShape } from '@napkin/core'
import type { SvelteShapeProps } from './index'

/** Reactive props object for mounted shape components. */
export function createShapeProps<S extends AnyShape>(initial: SvelteShapeProps<S>): SvelteShapeProps<S> {
  const props = $state(initial)
  return props
}
