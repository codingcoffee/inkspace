/**
 * @inkspace/svelte: a thin Svelte 5 layer over @inkspace/core.
 *
 *   <script>
 *     import { Inkspace, fromSignal } from '@inkspace/svelte'
 *   </script>
 *   <Inkspace options={{ sync: { url, docId } }} />
 */
import { defineShape, type AnyShape, type Editor, type ReadSignal, type ShapeUtil } from '@inkspace/core'
import { mount, unmount, type Component } from 'svelte'
import { createSubscriber } from 'svelte/reactivity'
import { createShapeProps as createProps } from './props.svelte'

export { default as Inkspace } from './Inkspace.svelte'
export { getInkspace, getEditor } from './context'

/**
 * Read an inkspace signal reactively from Svelte: `const tool = fromSignal(editor.tool)`
 * then use `tool.current` in markup or $derived. Subscribes only while read.
 */
export function fromSignal<T>(signal: ReadSignal<T>): { readonly current: T } {
  const subscribe = createSubscriber((update) => signal.subscribe(() => update()))
  return {
    get current() {
      subscribe()
      return signal.peek()
    },
  }
}

export interface SvelteShapeProps<S extends AnyShape = AnyShape> {
  shape: S
  editor: Editor
  selected: boolean
  zoom: number
}

/** A custom shape whose inside is a Svelte 5 component (props: shape, editor, selected, zoom). */
export function defineSvelteShape<S extends AnyShape = AnyShape>(
  def: Omit<ShapeUtil<S>, 'mount' | 'update' | 'unmount'> & { component: Component<SvelteShapeProps<S>> },
): ShapeUtil<S> {
  // Props are a $state-like proxy owned by us; updating it re-renders the component.
  const live = new WeakMap<HTMLElement, { props: SvelteShapeProps<S>; app: Record<string, unknown> }>()
  const { component, ...rest } = def
  return defineShape<S>({
    ...rest,
    mount(el, shape, ctx) {
      const host = document.createElement('div')
      host.className = 'inkspace-svelte-shape'
      host.style.cssText = 'position:absolute;inset:0'
      el.append(host)
      const props = createProps<S>({ shape, editor: ctx.editor, selected: ctx.selected, zoom: ctx.zoom })
      live.set(el, { props, app: mount(component, { target: host, props }) })
    },
    update(el, shape, _prev, ctx) {
      const entry = live.get(el)
      if (!entry) return
      entry.props.shape = shape
      entry.props.selected = ctx.selected
      entry.props.zoom = ctx.zoom
    },
    unmount(el) {
      const entry = live.get(el)
      live.delete(el)
      if (entry) void unmount(entry.app)
    },
  })
}
