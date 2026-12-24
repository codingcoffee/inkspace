/**
 * @inkspace/react: a thin React layer over @inkspace/core.
 *
 *   <Inkspace sync={{ url, docId }} user={{ name }} onMount={(n) => …} />
 *
 * Inside <Inkspace>, children can use useEditor() / useValue(signal) to build
 * custom UI around the canvas.
 */
import {
  createInkspace,
  defineShape,
  type Editor,
  type InkspaceInstance,
  type InkspaceOptions,
  type ReadSignal,
  type ShapeUtil,
  type AnyShape,
} from '@inkspace/core'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ComponentType,
  type ReactNode,
} from 'react'
import { createRoot, type Root } from 'react-dom/client'

const InkspaceContext = createContext<InkspaceInstance | null>(null)

export interface InkspaceProps extends InkspaceOptions {
  className?: string
  style?: CSSProperties
  /** Called once the canvas is mounted (and again if it is re-created for a new document). */
  onMount?: (instance: InkspaceInstance) => void | (() => void)
  /** Rendered over the canvas, with access to useEditor(). */
  children?: ReactNode
}

/**
 * The canvas. It is created once per document: changing `sync.url`/`sync.docId`
 * re-creates it; `theme` and `readOnly` are applied live; other options are
 * read at mount.
 */
export function Inkspace({ className, style, onMount, children, ...options }: InkspaceProps) {
  const ref = useRef<HTMLDivElement>(null)
  const [instance, setInstance] = useState<InkspaceInstance | null>(null)
  const optionsRef = useRef(options)
  optionsRef.current = options
  const onMountRef = useRef(onMount)
  onMountRef.current = onMount
  const key = `${options.sync?.url ?? ''}|${options.sync?.docId ?? ''}`

  useLayoutEffect(() => {
    const inst = createInkspace(ref.current!, optionsRef.current)
    setInstance(inst)
    const cleanup = onMountRef.current?.(inst)
    return () => {
      if (typeof cleanup === 'function') cleanup()
      setInstance(null)
      inst.destroy()
    }
  }, [key])

  // Follow later changes of the theme prop. The initial value already went into createInkspace,
  // where a theme the user picked (and that was remembered) takes precedence.
  const themeRef = useRef(options.theme)
  useEffect(() => {
    if (!instance || options.theme === themeRef.current) return
    themeRef.current = options.theme
    if (options.theme) instance.editor.setTheme(options.theme)
  }, [instance, options.theme])
  useEffect(() => {
    if (instance && options.readOnly !== undefined) instance.editor.readOnly.set(options.readOnly)
  }, [instance, options.readOnly])

  return (
    <div ref={ref} className={className} style={{ position: 'relative', width: '100%', height: '100%', ...style }}>
      {instance && children ? <InkspaceContext.Provider value={instance}>{children}</InkspaceContext.Provider> : null}
    </div>
  )
}

/** The inkspace instance of the nearest <Inkspace>. */
export function useInkspace(): InkspaceInstance {
  const inst = useContext(InkspaceContext)
  if (!inst) throw new Error('useInkspace() must be used inside <Inkspace>')
  return inst
}

/** The editor of the nearest <Inkspace>. */
export function useEditor(): Editor {
  return useInkspace().editor
}

/** Subscribe a component to an inkspace signal: `const tool = useValue(editor.tool)`. */
export function useValue<T>(signal: ReadSignal<T>): T {
  const subscribe = useCallback((onChange: () => void) => signal.subscribe(() => onChange()), [signal])
  const get = useCallback(() => signal.peek(), [signal])
  return useSyncExternalStore(subscribe, get, get)
}

export interface ReactShapeProps<S extends AnyShape = AnyShape> {
  shape: S
  editor: Editor
  selected: boolean
  zoom: number
}

/**
 * A custom shape rendered by a React component. Geometry, hit-testing,
 * selection and sync come from inkspace; the component draws the inside.
 */
export function defineReactShape<S extends AnyShape = AnyShape>(
  def: Omit<ShapeUtil<S>, 'mount' | 'update' | 'unmount'> & { component: ComponentType<ReactShapeProps<S>> },
): ShapeUtil<S> {
  const roots = new WeakMap<HTMLElement, Root>()
  const { component: Component, ...rest } = def
  return defineShape<S>({
    ...rest,
    mount(el, shape, ctx) {
      const host = document.createElement('div')
      host.className = 'inkspace-react-shape'
      host.style.cssText = 'position:absolute;inset:0'
      el.append(host)
      const root = createRoot(host)
      roots.set(el, root)
      root.render(<Component shape={shape} editor={ctx.editor} selected={ctx.selected} zoom={ctx.zoom} />)
    },
    update(el, shape, _prev, ctx) {
      roots.get(el)?.render(<Component shape={shape} editor={ctx.editor} selected={ctx.selected} zoom={ctx.zoom} />)
    },
    unmount(el) {
      const root = roots.get(el)
      roots.delete(el)
      // Unmounting synchronously during a React render warns; defer a tick.
      if (root) queueMicrotask(() => root.unmount())
    },
  })
}

export type { InkspaceInstance, InkspaceOptions, Editor } from '@inkspace/core'
