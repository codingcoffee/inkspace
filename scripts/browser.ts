/**
 * Minimal headless-browser driver for smoke tests and screenshots, without a
 * browser-automation dependency. Drives Firefox over WebDriver BiDi.
 *
 *   const b = await Browser.launch()
 *   const page = await b.open('http://localhost:8000/html/')
 *   await page.eval('1 + 1')
 *   await page.screenshot('/tmp/shot.png')
 */
import { spawn, type Subprocess } from 'bun'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const FIREFOX = process.env.FIREFOX_BIN ?? 'firefox'

class Connection {
  private id = 0
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>()
  readonly listeners: ((msg: any) => void)[] = []

  constructor(private ws: WebSocket) {
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data))
      if (msg.id !== undefined && this.pending.has(msg.id)) {
        const p = this.pending.get(msg.id)!
        this.pending.delete(msg.id)
        if (msg.type === 'error') p.reject(new Error(`${msg.error}: ${msg.message}`))
        else p.resolve(msg.result)
      } else for (const l of this.listeners) l(msg)
    })
  }

  send(method: string, params: Record<string, unknown> = {}): Promise<any> {
    const id = ++this.id
    this.ws.send(JSON.stringify({ id, method, params }))
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }))
  }
}

export class Page {
  readonly logs: string[] = []

  constructor(private conn: Connection, readonly context: string) {
    conn.listeners.push((msg) => {
      if (msg.method === 'log.entryAdded') this.logs.push(`[${msg.params.level}] ${msg.params.text}`)
    })
  }

  async goto(url: string) {
    await this.conn.send('browsingContext.navigate', { context: this.context, url, wait: 'complete' })
  }

  /** Evaluate an expression; the result is JSON round-tripped. */
  async eval<T = unknown>(expression: string): Promise<T> {
    const r = await this.conn.send('script.evaluate', {
      expression: `(async () => JSON.stringify(await (${expression})))()`,
      target: { context: this.context },
      awaitPromise: true,
    })
    if (r.type === 'exception') throw new Error(r.exceptionDetails?.text ?? 'evaluation failed')
    const v = r.result?.value
    return (v === undefined || v === 'undefined' ? undefined : JSON.parse(v)) as T
  }

  async waitFor(expression: string, timeout = 10000) {
    const start = Date.now()
    while (Date.now() - start < timeout) {
      try {
        if (await this.eval(expression)) return
      } catch {}
      await Bun.sleep(100)
    }
    throw new Error(`timeout waiting for ${expression}\n${this.logs.join('\n')}`)
  }

  async screenshot(path: string) {
    await this.activate()
    await this.eval('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))')
    const r = await this.conn.send('browsingContext.captureScreenshot', { context: this.context })
    await Bun.write(path, Buffer.from(r.data, 'base64'))
  }

  /** Bring this tab to the front (input only goes to the active tab). */
  async activate() {
    await this.conn.send('browsingContext.activate', { context: this.context })
  }

  private async pointer(actions: Record<string, unknown>[], modifiers: string[] = []) {
    await this.activate()
    const keys = modifiers.map((k) => ({ type: 'keyDown', value: k }))
    const all = [
      { type: 'key', id: 'keyboard', actions: [...keys, ...actions.map(() => ({ type: 'pause' })), ...modifiers.map((k) => ({ type: 'keyUp', value: k }))] },
      { type: 'pointer', id: 'mouse', parameters: { pointerType: 'mouse' }, actions: [...keys.map(() => ({ type: 'pause' })), ...actions] },
    ]
    await this.conn.send('input.performActions', { context: this.context, actions: all })
    await this.conn.send('input.releaseActions', { context: this.context })
  }

  async move(x: number, y: number) {
    await this.pointer([{ type: 'pointerMove', x: Math.round(x), y: Math.round(y) }])
  }

  /** Press, move in steps, release. Modifiers: WebDriver key values, e.g. '\uE008' (Shift). */
  async drag(from: [number, number], to: [number, number], steps = 12, modifiers: string[] = []) {
    const actions: Record<string, unknown>[] = [{ type: 'pointerMove', x: Math.round(from[0]), y: Math.round(from[1]) }, { type: 'pointerDown', button: 0 }]
    for (let i = 1; i <= steps; i++) {
      const t = i / steps
      actions.push({ type: 'pointerMove', x: Math.round(from[0] + (to[0] - from[0]) * t), y: Math.round(from[1] + (to[1] - from[1]) * t), duration: 16 })
    }
    actions.push({ type: 'pointerUp', button: 0 })
    await this.pointer(actions, modifiers)
  }

  async click(x: number, y: number, count = 1) {
    const actions: Record<string, unknown>[] = [{ type: 'pointerMove', x: Math.round(x), y: Math.round(y) }]
    for (let i = 0; i < count; i++) actions.push({ type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 })
    await this.pointer(actions)
  }

  /** Press a key (WebDriver key value, e.g. 'a', '\uE003' Backspace), with optional modifiers. */
  async key(value: string, modifiers: string[] = []) {
    await this.activate()
    const actions = [
      ...modifiers.map((k) => ({ type: 'keyDown', value: k })),
      { type: 'keyDown', value },
      { type: 'keyUp', value },
      ...modifiers.map((k) => ({ type: 'keyUp', value: k })),
    ]
    await this.conn.send('input.performActions', { context: this.context, actions: [{ type: 'key', id: 'keyboard', actions }] })
  }

  async type(text: string) {
    for (const ch of text) await this.key(ch)
  }
}

export const Keys = { Shift: '\uE008', Control: '\uE009', Alt: '\uE00A', Meta: '\uE03D', Enter: '\uE007', Escape: '\uE00C', Backspace: '\uE003', Delete: '\uE017' }

export class Browser {
  private constructor(private proc: Subprocess, private conn: Connection, private profile: string) {}

  static async launch(port = 9420 + Math.floor(Math.random() * 400)): Promise<Browser> {
    const profile = mkdtempSync(join(tmpdir(), 'inkspace-ff-'))
    await Bun.write(join(profile, 'user.js'), [
      'user_pref("remote.active-protocols", 1);',
      'user_pref("browser.shell.checkDefaultBrowser", false);',
      'user_pref("datareporting.policy.dataSubmissionEnabled", false);',
      'user_pref("toolkit.telemetry.reportingpolicy.firstRun", false);',
      'user_pref("network.proxy.type", 0);',
    ].join('\n'))
    const proc = spawn([FIREFOX, '--headless', `--remote-debugging-port=${port}`, '--profile', profile, '--no-remote', '--width=1400', '--height=900'], {
      stdout: 'ignore',
      stderr: 'ignore',
    })
    for (let i = 0; i < 100; i++) {
      try {
        const ws = new WebSocket(`ws://127.0.0.1:${port}/session`)
        const ok = await new Promise<boolean>((resolve) => {
          ws.addEventListener('open', () => resolve(true), { once: true })
          ws.addEventListener('error', () => resolve(false), { once: true })
        })
        if (ok) {
          const conn = new Connection(ws)
          await conn.send('session.new', { capabilities: {} })
          await conn.send('session.subscribe', { events: ['log.entryAdded'] })
          return new Browser(proc, conn, profile)
        }
      } catch {}
      await Bun.sleep(150)
    }
    proc.kill()
    await proc.exited
    rmSync(profile, { recursive: true, force: true })
    throw new Error('firefox did not start')
  }

  async open(url: string, size = { width: 1400, height: 900 }): Promise<Page> {
    const { context } = await this.conn.send('browsingContext.create', { type: 'tab' })
    await this.conn.send('browsingContext.setViewport', { context, viewport: size })
    const page = new Page(this.conn, context)
    await page.goto(url)
    return page
  }

  /** Stop Firefox and delete its temporary profile (each one is ~50 MB). */
  async close() {
    this.proc.kill()
    await this.proc.exited
    rmSync(this.profile, { recursive: true, force: true })
  }
}
