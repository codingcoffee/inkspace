#!/usr/bin/env bun
/**
 * Dev setup: the inkspace server (sync, REST, MCP, AI proxy) in watch mode plus
 * the website with live reload: the landing page at /, the docs at /docs/ and the
 * framework playground at /playground/. Open http://localhost:8000.
 *
 * Environment: DEV_PORT (8000), DEV_HOST (127.0.0.1; 0.0.0.0 in containers),
 * DEV_ALLOWED_HOSTS, SERVER_PORT (8787), and everything inkspace-server reads
 * (INKSPACE_DB_URL, ANTHROPIC_API_KEY, ...).
 */
import { resolve } from 'node:path'

const root = resolve(import.meta.dir, '..')
const serverPort = process.env.SERVER_PORT ?? '8787'
const colors = { server: '\x1b[35m', site: '\x1b[36m' } as const
const reset = '\x1b[0m'

type Name = keyof typeof colors
const children = new Map<Name, Bun.Subprocess>()
let stopping = false

function run(name: Name, cmd: string[], cwd: string, env: Record<string, string | undefined>) {
  const proc = Bun.spawn(cmd, { cwd, env: { ...process.env, ...env, FORCE_COLOR: '1' }, stdout: 'pipe', stderr: 'pipe' })
  children.set(name, proc)
  const prefix = `${colors[name]}[${name}]${reset} `
  const pipe = async (stream: ReadableStream<Uint8Array>, out: NodeJS.WriteStream) => {
    const decoder = new TextDecoder()
    let buf = ''
    for await (const chunk of stream) {
      buf += decoder.decode(chunk, { stream: true })
      const lines = buf.split('\n')
      buf = lines.pop()!
      for (const line of lines) out.write(prefix + line + '\n')
    }
    if (buf) out.write(prefix + buf + '\n')
  }
  void pipe(proc.stdout, process.stdout)
  void pipe(proc.stderr, process.stderr)
  void proc.exited.then((code) => {
    if (stopping) return
    console.error(`${prefix}exited with code ${code}; stopping`)
    void stop(code || 1)
  })
}

async function stop(code = 0) {
  if (stopping) return
  stopping = true
  for (const p of children.values()) p.kill('SIGTERM')
  await Promise.race([Promise.all([...children.values()].map((p) => p.exited)), Bun.sleep(3000)])
  process.exit(code)
}
process.on('SIGINT', () => void stop(0))
process.on('SIGTERM', () => void stop(0))

run('server', ['bun', '--watch', 'packages/server/src/cli.ts'], root, {
  PORT: serverPort,
  HOST: '127.0.0.1',
  INKSPACE_DB_URL: process.env.INKSPACE_DB_URL ?? resolve(root, 'data/inkspace.db'),
})
run('site', ['bun', '--bun', 'x', 'vite'], resolve(root, 'website'), {
  INKSPACE_SERVER_URL: `http://127.0.0.1:${serverPort}`,
})
