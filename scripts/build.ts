#!/usr/bin/env bun
/**
 * Production build: the publishable packages (dist/, including the <script>
 * bundle), the demo app (static, multi-page) and the landing page.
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
await step('demo app', ['bun', '--bun', 'x', 'vite', 'build'], resolve(root, 'apps/demo'))
// The landing page has its own build when present.
if (await Bun.file(resolve(root, 'website/package.json')).exists()) {
  await step('website', ['bun', 'run', 'build'], resolve(root, 'website'))
}
