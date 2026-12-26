#!/usr/bin/env bun
/**
 * Production build: the publishable packages (dist/, including the <script>
 * bundle) and the website (landing page, docs and playground; static, multi-page).
 * The server runs from TypeScript source with Bun, so it needs no build step.
 */
import { resolve } from 'node:path'

const root = resolve(import.meta.dir, '..')

async function step(name: string, cmd: string[], cwd: string) {
  const t = performance.now()
  const proc = Bun.spawn(cmd, { cwd, stdout: 'inherit', stderr: 'inherit' })
  const code = await proc.exited
  if (code !== 0) {
    console.error(`✗ ${name} failed (${code})`)
    process.exit(code)
  }
  console.log(`✓ ${name} (${Math.round(performance.now() - t)} ms)`)
}

await step('packages', ['bun', 'scripts/build-packages.ts'], root)
await step('website', ['bun', 'run', 'build'], resolve(root, 'website'))
