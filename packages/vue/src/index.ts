/**
 * @napkin/vue: a thin Vue 3 layer over @napkin/core.
 *
 *   <Napkin :options="{ sync: { url, docId } }" @mount="onMount" />
 *
 * Children in the default slot can call useEditor() / useValue(signal).
 */
import {
  createNapkin,
  defineShape,
  type AnyShape,
  type Editor,
  type NapkinInstance,
  type NapkinOptions,
  type ReadSignal,
  type ShapeUtil,
} from '@napkin/core'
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

const NAPKIN_KEY: InjectionKey<ShallowRef<NapkinInstance | null>> = Symbol('napkin')

/**
 * The canvas. Re-created when `options.sync` points at another document;
 * `theme` and `readOnly` apply live; other options are read at mount.
 */
export const Napkin = defineComponent({
  name: 'Napkin',
  props: {
    options: { type: Object as PropType<NapkinOptions>, default: () => ({}) },
  },
  emits: {
    mount: (_instance: NapkinInstance) => true,
  },
  setup(props, { emit, slots }) {
    const el = ref<HTMLDivElement | null>(null)
    const instance = shallowRef<NapkinInstance | null>(null)
    provide(NAPKIN_KEY, instance)

    const create = () => {
      instance.value?.destroy()
      instance.value = createNapkin(el.value!, props.options)
      emit('mount', instance.value)
    }
    onMounted(create)
    onBeforeUnmount(() => {
      instance.value?.destroy()
      instance.value = null
    })
    watch(() => [props.options.sync?.url, props.options.sync?.docId], create)
    watch(() => props.options.theme, (t) => t && instance.value?.editor.setTheme(t))
    watch(() => props.options.readOnly, (r) => r !== undefined && instance.value?.editor.readOnly.set(r))

    return () => h('div', { ref: el, style: 'position:relative;width:100%;height:100%' }, instance.value ? slots.default?.() : undefined)
  },
})

/** The napkin instance of the nearest <Napkin> (null until mounted). */
export function useNapkin(): Readonly<ShallowRef<NapkinInstance | null>> {
  const inst = inject(NAPKIN_KEY, null)
  if (!inst) throw new Error('useNapkin() must be used inside <Napkin>')
  return inst
}

/** The editor of the nearest <Napkin>. Children only render once it exists. */
export function useEditor(): Editor {
  const inst = useNapkin().value
  if (!inst) throw new Error('useEditor() called before <Napkin> mounted')
  return inst.editor
}

/** A read-only ref that follows a napkin signal: `const tool = useValue(editor.tool)`. */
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
      host.className = 'napkin-vue-shape'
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

export type { NapkinInstance, NapkinOptions, Editor } from '@napkin/core'
