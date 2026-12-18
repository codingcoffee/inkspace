/**
 * A tiny signals implementation: atoms hold values, computeds derive them
 * lazily with automatic dependency tracking, and effects re-run when the
 * signals they read change. Updates inside `batch()` notify once.
 */

export interface ReadSignal<T> {
  get(): T
  /** Read without tracking a dependency. */
  peek(): T
  subscribe(fn: (value: T) => void): () => void
}

export interface Atom<T> extends ReadSignal<T> {
  set(value: T): void
  update(fn: (prev: T) => T): void
}

type Observer = { notify(): void; deps: Set<Source> }
type Source = { observers: Set<Observer> }

let current: Observer | null = null
let batchDepth = 0
const pending = new Set<Observer>()

function track(source: Source) {
  if (current) {
    source.observers.add(current)
    current.deps.add(source)
  }
}

function notifyObservers(source: Source) {
  for (const o of [...source.observers]) {
    if (batchDepth > 0) pending.add(o)
    else o.notify()
  }
}

export function batch<T>(fn: () => T): T {
  batchDepth++
  try {
    return fn()
  } finally {
    if (--batchDepth === 0) {
      // Notifications can enqueue more observers; drain until stable.
      while (pending.size) {
        const list = [...pending]
        pending.clear()
        for (const o of list) o.notify()
      }
    }
  }
}

export function untracked<T>(fn: () => T): T {
  const prev = current
  current = null
  try {
    return fn()
  } finally {
    current = prev
  }
}

function cleanup(o: Observer) {
  for (const d of o.deps) d.observers.delete(o)
  o.deps.clear()
}

export function atom<T>(initial: T, equals: (a: T, b: T) => boolean = Object.is): Atom<T> {
  let value = initial
  const source: Source = { observers: new Set() }
  const self: Atom<T> = {
    get() {
      track(source)
      return value
    },
    peek: () => value,
    set(next) {
      if (equals(value, next)) return
      value = next
      notifyObservers(source)
    },
    update(fn) {
      self.set(fn(value))
    },
    subscribe(fn) {
      return effect(() => fn(self.get()))
    },
  }
  return self
}

export function computed<T>(fn: () => T, equals: (a: T, b: T) => boolean = Object.is): ReadSignal<T> {
  let value: T
  let dirty = true
  let initialized = false
  const source: Source = { observers: new Set() }
  const observer: Observer = {
    deps: new Set(),
    notify() {
      if (dirty) return
      dirty = true
      notifyObservers(source)
    },
  }
  const recompute = () => {
    cleanup(observer)
    const prev = current
    current = observer
    try {
      const next = fn()
      if (!initialized || !equals(value, next)) value = next
      initialized = true
    } finally {
      current = prev
      dirty = false
    }
  }
  const self: ReadSignal<T> = {
    get() {
      track(source)
      if (dirty) recompute()
      return value
    },
    peek() {
      if (dirty) untracked(recompute)
      return value
    },
    subscribe(fn) {
      return effect(() => fn(self.get()))
    },
  }
  return self
}

/** Runs `fn` now and whenever a signal it read changes. Returns a disposer. */
export function effect(fn: () => void | (() => void)): () => void {
  let teardown: void | (() => void)
  let disposed = false
  const observer: Observer = {
    deps: new Set(),
    notify() {
      if (!disposed) run()
    },
  }
  const run = () => {
    if (typeof teardown === 'function') teardown()
    cleanup(observer)
    const prev = current
    current = observer
    try {
      teardown = fn()
    } finally {
      current = prev
    }
  }
  run()
  return () => {
    disposed = true
    if (typeof teardown === 'function') teardown()
    cleanup(observer)
  }
}
