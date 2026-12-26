#!/usr/bin/env bun
/**
 * Checks a sync server against the inkspace wire protocol (docs/sync-protocol.md),
 * using the real browser provider:
 *
 *   bun examples/sync-server/conformance.ts -- go -C examples/sync-server/go run .
 *   bun examples/sync-server/conformance.ts --url ws://127.0.0.1:8790/sync   # a server you started (skips restarts)
 *
 * The command is started with PORT, DATA_DIR, and for the access checks
 * WRITE_TOKEN / READ_TOKEN. Boards must be stored as DATA_DIR/<docId>.log:
 * records of a 4-byte big-endian length followed by a Yjs update.
 */
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createConnection } from 'node:net'
import { spawn, type ChildProcess } from 'node:child_process'
import { InkspaceProvider } from '../../packages/core/src/sync/provider'
import { InkspaceStore } from '../../packages/core/src/model/store'

const args = process.argv.slice(2)
const urlFlag = args.indexOf('--url')
const external = urlFlag >= 0 ? args[urlFlag + 1]! : null
// Bun may swallow a leading `--`, so accept the command with or without it.
const sep = args.indexOf('--')
const command = external ? [] : sep >= 0 ? args.slice(sep + 1) : args
if (!external && !command.length) {
  console.error('usage: bun conformance.ts -- <server command…>   or   bun conformance.ts --url ws://host:port/sync')
  process.exit(2)
}

const root = resolve(import.meta.dir, '../..')
const port = 20000 + Math.floor(Math.random() * 20000)
const dataDir = mkdtempSync(join(tmpdir(), 'inkspace-conformance-'))
const base = external ?? `ws://127.0.0.1:${port}/sync`
let server: ChildProcess | null = null
const results: { name: string; ok: boolean; detail?: string }[] = []
const open: InkspaceProvider[] = []

// Helpers -----------------------------------------------------------------------

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function until(what: string, fn: () => boolean, timeout = 5000) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    if (fn()) return
    await sleep(25)
  }
  throw new Error(`timed out waiting for ${what}`)
}

function portOpen(): Promise<boolean> {
  return new Promise((r) => {
    const s = createConnection({ host: '127.0.0.1', port }, () => (s.end(), r(true)))
    s.on('error', () => r(false))
  })
}

async function start(env: Record<string, string> = {}) {
  if (external) return
  // Its own process group, so stopping it also stops what `go run` / `cargo run` started.
  server = spawn(command[0]!, command.slice(1), {
    cwd: root,
    env: { ...process.env, PORT: String(port), DATA_DIR: dataDir, ...env },
    stdio: 'inherit',
    detached: true,
  })
  const end = Date.now() + 120_000 // first `cargo run` / `go run` compiles
  while (Date.now() < end) {
    if (server.exitCode !== null) throw new Error(`server exited with code ${server.exitCode}`)
    if (await portOpen()) return
    await sleep(100)
  }
  throw new Error('server did not start listening')
}

async function stop() {
  if (!server) return
  const proc = server
  const exited = new Promise((r) => (proc.exitCode !== null || proc.signalCode !== null ? r(null) : proc.once('exit', r)))
  const signal = (sig: NodeJS.Signals) => {
    try {
      process.kill(-proc.pid!, sig)
    } catch {
      // the group is already gone
    }
  }
  signal('SIGTERM')
  await Promise.race([exited, sleep(5000)])
  signal('SIGKILL')
  await exited
  server = null
  while (await portOpen()) await sleep(50)
}

function connect(docId: string, params?: Record<string, string>) {
  const p = new InkspaceProvider({ url: base, docId, params })
  open.push(p)
  return { p, store: new InkspaceStore(p.doc) }
}

function close(...ps: InkspaceProvider[]) {
  for (const p of ps) {
    p.destroy()
    open.splice(open.indexOf(p), 1)
  }
}

function records(docId: string): number {
  const file = join(dataDir, `${docId}.log`)
  if (!existsSync(file)) return 0
  const buf = readFileSync(file)
  let n = 0
  for (let i = 0; i + 4 <= buf.length; n++) i += 4 + buf.readUInt32BE(i)
  return n
}

async function check(name: string, fn: () => Promise<void>) {
  try {
    await fn()
    results.push({ name, ok: true })
    console.log(`  ✓ ${name}`)
  } catch (err) {
    results.push({ name, ok: false, detail: err instanceof Error ? err.message : String(err) })
    console.log(`  ✗ ${name}: ${err instanceof Error ? err.message : err}`)
  }
}

// Checks ------------------------------------------------------------------------

async function run() {
  console.log(external ? `server: ${external}` : `server: ${command.join(' ')} (port ${port}, data ${dataDir})`)
  await start()
  const doc = `conf-${Date.now().toString(36)}`

  await check('two clients sync both ways', async () => {
    const a = connect(doc)
    const b = connect(doc)
    await Promise.all([a.p.whenSynced(), b.p.whenSynced()])
    a.store.ensureDefaultPage()
    const s = a.store.createShape({ type: 'rect', x: 10, y: 20, text: 'from a' })
    await until('b to see a\'s shape', () => b.store.getShape(s.id)?.text === 'from a')
    b.store.updateShape(s.id, { x: 99 })
    await until('a to see b\'s edit', () => a.store.getShape(s.id)?.x === 99)
    close(a.p, b.p)
  })

  await check('a late joiner receives the board', async () => {
    const c = connect(doc)
    await c.p.whenSynced()
    if (c.store.allShapes().length !== 1) throw new Error(`expected 1 shape, got ${c.store.allShapes().length}`)
    close(c.p)
  })

  await check('saved turns true once the server stored an edit', async () => {
    const a = connect(doc)
    await a.p.whenSynced()
    await until('initial saved', () => a.p.saved.peek())
    a.store.createShape({ type: 'ellipse', text: 'saved?' })
    if (a.p.saved.peek()) throw new Error('saved should be false right after an edit')
    await until('saved after the edit', () => a.p.saved.peek())
    close(a.p)
  })

  await check('presence is relayed, and removed when a client leaves', async () => {
    const a = connect(doc)
    const b = connect(doc)
    await Promise.all([a.p.whenSynced(), b.p.whenSynced()])
    a.p.awareness.setLocalState({ user: { id: 'a', name: 'Ada' }, cursor: { x: 1, y: 2 } })
    const aid = a.p.doc.clientID
    await until('b to see a\'s cursor', () => (b.p.awareness.getStates().get(aid) as { user?: { name?: string } } | undefined)?.user?.name === 'Ada')
    close(a.p)
    await until('a\'s cursor to disappear for b', () => !b.p.awareness.getStates().has(aid), 3000)
    close(b.p)
  })

  await check('a new client sees presence that was set before it joined', async () => {
    const a = connect(doc)
    await a.p.whenSynced()
    a.p.awareness.setLocalState({ user: { id: 'a', name: 'Ada' } })
    await sleep(200)
    const b = connect(doc)
    await b.p.whenSynced()
    await until('b to see a', () => b.p.awareness.getStates().has(a.p.doc.clientID))
    close(a.p, b.p)
  })

  await check('edits made offline reach the server on reconnect', async () => {
    const a = connect(doc)
    await a.p.whenSynced()
    a.p.disconnect()
    const s = a.store.createShape({ type: 'sticky', text: 'offline' })
    if (a.p.saved.peek()) throw new Error('saved should be false while offline')
    a.p.connect()
    await until('saved after reconnecting', () => a.p.saved.peek())
    const b = connect(doc)
    await b.p.whenSynced()
    await until('b to see the offline edit', () => !!b.store.getShape(s.id))
    close(a.p, b.p)
  })

  if (!external) {
    await check('boards survive a restart', async () => {
      const before = connect(doc)
      await before.p.whenSynced()
      const count = before.store.allShapes().length
      close(before.p)
      await stop()
      await start()
      const after = connect(doc)
      await after.p.whenSynced()
      if (after.store.allShapes().length !== count) throw new Error(`expected ${count} shapes, got ${after.store.allShapes().length}`)
      close(after.p)
    })

    await check('the log is compacted when a writer connects', async () => {
      const id = `${doc}-compact`
      const a = connect(id)
      await a.p.whenSynced()
      a.store.ensureDefaultPage()
      const s = a.store.createShape({ type: 'rect' })
      for (let i = 0; i < 40; i++) {
        a.store.updateShape(s.id, { x: i })
        await sleep(5)
      }
      await until('saved', () => a.p.saved.peek())
      const grown = records(id)
      if (grown < 20) throw new Error(`expected the log to hold the edits, found ${grown} records`)
      close(a.p)
      const b = connect(id)
      await b.p.whenSynced()
      await until('b saved its reply', () => b.p.saved.peek())
      await sleep(200)
      const compacted = records(id)
      if (compacted > 3) throw new Error(`expected at most 3 records after compaction, found ${compacted} (was ${grown})`)
      if (b.store.getShape(s.id)?.x !== 39) throw new Error('b lost edits')
      close(b.p)
      const c = connect(id)
      await c.p.whenSynced()
      if (c.store.getShape(s.id)?.x !== 39) throw new Error('the compacted log lost edits')
      close(c.p)
    })

    await stop()
    await start({ WRITE_TOKEN: 'w-secret', READ_TOKEN: 'r-secret' })

    await check('the write token writes', async () => {
      const w = connect(doc, { token: 'w-secret' })
      await w.p.whenSynced()
      if (w.p.session.peek()?.readOnly !== false) throw new Error(`session.readOnly should be false, got ${JSON.stringify(w.p.session.peek())}`)
      close(w.p)
    })

    await check('the read token reads, and its edits are ignored', async () => {
      const r = connect(doc, { token: 'r-secret' })
      const w = connect(doc, { token: 'w-secret' })
      await Promise.all([r.p.whenSynced(), w.p.whenSynced()])
      if (r.p.session.peek()?.readOnly !== true) throw new Error(`session.readOnly should be true, got ${JSON.stringify(r.p.session.peek())}`)
      if (r.store.allShapes().length === 0) throw new Error('the reader did not receive the board')
      const s = r.store.createShape({ type: 'rect', text: 'should not spread' })
      await until('the reader\'s edit to be acknowledged', () => r.p.saved.peek())
      await sleep(300)
      if (w.store.getShape(s.id)) throw new Error('a read-only edit reached another client')
      close(r.p, w.p)
      const fresh = connect(doc, { token: 'w-secret' })
      await fresh.p.whenSynced()
      if (fresh.store.getShape(s.id)) throw new Error('a read-only edit was stored')
      close(fresh.p)
    })

    await check('a wrong token is refused for good', async () => {
      const x = connect(doc, { token: 'nope' })
      let denied = ''
      x.p.on('auth-denied', (reason) => (denied = reason))
      await until('auth-denied', () => !!denied)
      await sleep(800)
      if (x.p.status.peek() !== 'disconnected') throw new Error(`expected to stay disconnected, status is ${x.p.status.peek()}`)
      close(x.p)
    })

    await check('document ids that could escape DATA_DIR are refused', async () => {
      const code = await new Promise<number>((r) => {
        const ws = new WebSocket(`${base}/..%2F..%2Fescape?token=w-secret`)
        ws.binaryType = 'arraybuffer'
        const t = setTimeout(() => (ws.close(), r(-1)), 3000)
        ws.onclose = (e) => (clearTimeout(t), r(e.code))
        ws.onerror = () => {}
      })
      if (code === -1) throw new Error('the connection stayed open')
      if (existsSync(join(dataDir, '..', 'escape.log')) || existsSync(resolve(dataDir, '../../escape.log'))) throw new Error('a file was written outside DATA_DIR')
    })
  }
}

let failed = false
try {
  await run()
} catch (err) {
  console.error(err)
  failed = true
} finally {
  for (const p of [...open]) p.destroy()
  await stop()
  rmSync(dataDir, { recursive: true, force: true })
}
const bad = results.filter((r) => !r.ok)
console.log(`\n${results.length - bad.length}/${results.length} passed`)
process.exit(failed || bad.length ? 1 : 0)

