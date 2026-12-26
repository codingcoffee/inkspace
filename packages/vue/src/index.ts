/**
 * @inkspace/vue: a thin Vue 3 layer over @inkspace/core.
 *
 *   <Inkspace :options="{ sync: { url, docId } }" @mount="onMount" />
 *
 * Children in the default slot can call useEditor() / useValue(signal).
 */
import {
  createInkspace,
  defineShape,
  type AnyShape,
  type Editor,
  type InkspaceInstance,
  type InkspaceOptions,
  type ReadSignal,
  type ShapeUtil,
} from '@inkspace/core'
import {
  defineComponent,
  getCurrentScope,
  h,
  inject,
  onBeforeUnmount,
  onMounted,
  onScopeDispose,
  provide,
  readonly,
  ref,
  render,
  shallowRef,
  watch,
  type Component,
  type InjectionKey,
  type PropType,
  type Ref,
  type ShallowRef,
} from 'vue'

const INKSPACE_KEY: InjectionKey<ShallowRef<InkspaceInstance | null>> = Symbol('inkspace')

/**
 * The canvas. Re-created when `options.sync` points at another document;
 * `theme` and `readOnly` apply live; other options are read at mount.
 */
export const Inkspace = defineComponent({
  name: 'Inkspace',
  props: {
    options: { type: Object as PropType<InkspaceOptions>, default: () => ({}) },
  },
  emits: {
    mount: (_instance: InkspaceInstance) => true,
  },
  setup(props, { emit, slots }) {
    const el = ref<HTMLDivElement | null>(null)
    const instance = shallowRef<InkspaceInstance | null>(null)
    provide(INKSPACE_KEY, instance)

    const create = () => {
      instance.value?.destroy()
      instance.value = createInkspace(el.value!, props.options)
      emit('mount', instance.value)
    }
    onMounted(create)
    onBeforeUnmount(() => {
      instance.value?.destroy()
      instance.value = null
    })
    // Separate sources, so Vue compares each value; a getter returning a new array
    // would count every new options object as a change and rebuild the board.
    watch([() => props.options.sync?.url, () => props.options.sync?.docId], create)
    watch(() => props.options.theme, (t) => t && instance.value?.editor.setTheme(t))
    watch(() => props.options.readOnly, (r) => r !== undefined && instance.value?.editor.readOnly.set(r))

    return () => h('div', { ref: el, style: 'position:relative;width:100%;height:100%' }, instance.value ? slots.default?.() : undefined)
  },
})

/** The inkspace instance of the nearest <Inkspace> (null until mounted). */
export function useInkspace(): Readonly<ShallowRef<InkspaceInstance | null>> {
  const inst = inject(INKSPACE_KEY, null)
  if (!inst) throw new Error('useInkspace() must be used inside <Inkspace>')
  return inst
}

/** The editor of the nearest <Inkspace>. Children only render once it exists. */
export function useEditor(): Editor {
  const inst = useInkspace().value
  if (!inst) throw new Error('useEditor() called before <Inkspace> mounted')
  return inst.editor
}

/** A read-only ref that follows an inkspace signal: `const tool = useValue(editor.tool)`. */
export function useValue<T>(signal: ReadSignal<T>): Readonly<Ref<T>> {
  const value = shallowRef(signal.peek()) as ShallowRef<T>
  const off = signal.subscribe((v) => {
    value.value = v
  })
  if (getCurrentScope()) onScopeDispose(off)
  return readonly(value) as Readonly<Ref<T>>
}

export interface VueShapeProps<S extends AnyShape = AnyShape> {
  shape: S
  editor: Editor
  selected: boolean
  zoom: number
}

/** A custom shape whose inside is a Vue component (props: shape, editor, selected, zoom). */
export function defineVueShape<S extends AnyShape = AnyShape>(
  def: Omit<ShapeUtil<S>, 'mount' | 'update' | 'unmount'> & { component: Component },
): ShapeUtil<S> {
  const hosts = new WeakMap<HTMLElement, HTMLElement>()
  const { component, ...rest } = def
  return defineShape<S>({
    ...rest,
    mount(el, shape, ctx) {
      const host = document.createElement('div')
      host.className = 'inkspace-vue-shape'
      host.style.cssText = 'position:absolute;inset:0'
      el.append(host)
      hosts.set(el, host)
      render(h(component, { shape, editor: ctx.editor, selected: ctx.selected, zoom: ctx.zoom }), host)
    },
    update(el, shape, _prev, ctx) {
      const host = hosts.get(el)
      if (host) render(h(component, { shape, editor: ctx.editor, selected: ctx.selected, zoom: ctx.zoom }), host)
    },
    unmount(el) {
      const host = hosts.get(el)
      hosts.delete(el)
      if (host) render(null, host)
    },
  })
}

export type { InkspaceInstance, InkspaceOptions, Editor } from '@inkspace/core'
