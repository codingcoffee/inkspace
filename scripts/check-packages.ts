#!/usr/bin/env bun
/**
 * Checks the packages as npm will see them, before anything is published:
 *
 *   1. packs each package (`bun pm pack`, the same tarball `bun publish` uploads)
 *   2. checks every file its package.json points at is in the tarball, and that
 *      nothing that shouldn't ship (tests, .env, databases) is
 *   3. installs the tarballs into a fresh app outside the monorepo and
 *        - bundles the browser packages for the browser (the dist/ files),
 *        - type-checks an app against their .d.ts files,
 *        - imports the Bun packages (server, mcp) under Bun.
 *
 * Run `bun scripts/build-packages.ts` first.
 *
 *   bun scripts/check-packages.ts [--keep]
 */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { $ } from 'bun'

const root = resolve(import.meta.dir, '..')
const PACKAGES = ['core', 'element', 'react', 'vue', 'svelte', 'mcp', 'server']
const keep = process.argv.includes('--keep')

const work = await mkdtemp(join(tmpdir(), 'inkspace-check-'))
const packs = join(work, 'packs')
const app = join(work, 'app')
let failures = 0
const fail = (msg: string) => {
  failures++
  console.error(`✗ ${msg}`)
}

/** Every path a package.json points at: main, module, types, bin, exports… */
function targets(manifest: any): string[] {
  const out: string[] = []
  const walk = (v: unknown) => {
    if (typeof v === 'string') out.push(v)
    else if (v && typeof v === 'object') Object.values(v).forEach(walk)
  }
  for (const key of ['main', 'module', 'types', 'svelte', 'unpkg', 'jsdelivr', 'bin', 'exports']) walk(manifest[key])
  return [...new Set(out)].filter((p) => p.startsWith('./')).map((p) => p.slice(2))
}

const FORBIDDEN = [/(^|\/)\.env/, /(^|\/)test\//, /\.test\.ts$/, /\.(db|sqlite)(-|$)/, /node_modules\//, /tsconfig\.build\.json$/]

/** Yjs warns with this string when it is loaded twice; each copy of Yjs contains it once. */
const yjsCopies = (js: string) => js.split('Yjs was already imported').length - 1

const tarballs: Record<string, string> = {}
const versions: Record<string, string> = {}

for (const name of PACKAGES) {
  const dir = join(root, 'packages', name)
  const manifest = await Bun.file(join(dir, 'package.json')).json()
  versions[manifest.name] = manifest.version
  const out = await $`bun pm pack --destination ${packs} --quiet`.cwd(dir).text()
  const tarball = out.trim().split('\n').pop()!.trim()
  const file = tarball.startsWith('/') ? tarball : join(packs, tarball.split('/').pop()!)
  tarballs[manifest.name] = file

  const files = (await $`tar -tzf ${file}`.text()).trim().split('\n').map((f) => f.replace(/^package\//, ''))
  const packed = JSON.parse(await $`tar -xzOf ${file} package/package.json`.text())

  for (const t of targets(packed)) if (!files.includes(t)) fail(`${manifest.name}: package.json points at ${t}, which isn't in the package`)
  for (const f of ['package.json', 'README.md', 'LICENSE']) if (!files.includes(f)) fail(`${manifest.name}: ${f} is missing`)
  for (const f of files) if (FORBIDDEN.some((re) => re.test(f))) fail(`${manifest.name}: ${f} shouldn't be published`)
  for (const [dep, range] of Object.entries({ ...packed.dependencies, ...packed.peerDependencies }))
    if (String(range).startsWith('workspace:')) fail(`${manifest.name}: ${dep} is still ${range}`)

  // yjs must stay an import, so the app and every package share one copy (0.1.5 shipped
  // one inside @inkspace/core, and shapes synced from the server lost their props).
  // Only the plain-<script> bundle carries its own, exactly one.
  for (const f of files.filter((f) => f.endsWith('.js'))) {
    const copies = yjsCopies(await $`tar -xzOf ${file} ${'package/' + f}`.text())
    const expected = f.endsWith('.iife.js') ? 1 : 0
    if (copies !== expected) fail(`${manifest.name}: ${f} contains ${copies} copies of yjs, expected ${expected}`)
  }

  const size = (await Bun.file(file).arrayBuffer()).byteLength
  console.log(`✓ packed ${manifest.name}@${manifest.version}: ${files.length} files, ${(size / 1024).toFixed(0)} kB`)
}

// A fresh app that can only see the tarballs. `overrides` points the packages'
// dependencies on each other at the tarballs too, since nothing is on npm yet.
const repo = await Bun.file(join(root, 'package.json')).json()
const devVersion = async (pkg: string, dep: string) => (await Bun.file(join(root, 'packages', pkg, 'package.json')).json()).devDependencies[dep]
const local = Object.fromEntries(Object.entries(tarballs).map(([n, f]) => [n, `file:${f}`]))
await Bun.write(
  join(app, 'package.json'),
  JSON.stringify(
    {
      name: 'inkspace-check-app',
      private: true,
      type: 'module',
      dependencies: {
        ...local,
        react: await devVersion('react', 'react'),
        'react-dom': await devVersion('react', 'react-dom'),
        vue: await devVersion('vue', 'vue'),
        svelte: await devVersion('svelte', 'svelte'),
      },
      devDependencies: {
        '@types/react': await devVersion('react', '@types/react'),
        '@types/react-dom': await devVersion('react', '@types/react-dom'),
        typescript: repo.devDependencies.typescript,
      },
      overrides: local,
    },
    null,
    2,
  ),
)

await Bun.write(
  join(app, 'browser.ts'),
  `import { createInkspace, defineShape } from '@inkspace/core'
import { InkspaceStore } from '@inkspace/core/model'
import { InkspaceProvider } from '@inkspace/core/sync'
import { AI_TOOLS } from '@inkspace/core/ai'
import '@inkspace/core/style.css'
import { Inkspace, useEditor } from '@inkspace/react'
import { Inkspace as VueInkspace } from '@inkspace/vue'
import { defineInkspaceElement } from '@inkspace/element'
console.log(createInkspace, defineShape, InkspaceStore, InkspaceProvider, AI_TOOLS, Inkspace, useEditor, VueInkspace, defineInkspaceElement)
`,
)

await Bun.write(
  join(app, 'types.ts'),
  `import { createInkspace, type InkspaceInstance, type InkspaceOptions, type Editor } from '@inkspace/core'
import { InkspaceStore } from '@inkspace/core/model'
import { Inkspace, useEditor } from '@inkspace/react'
import { Inkspace as VueInkspace } from '@inkspace/vue'
import { InkspaceCanvasElement } from '@inkspace/element'

const options: InkspaceOptions = { tools: ['draw', 'sticky'], pages: false }
export function mount(el: HTMLElement): InkspaceInstance {
  const app = createInkspace(el, options)
  const editor: Editor = app.editor
  editor.setTool('draw')
  return app
}
export const store: InkspaceStore = new InkspaceStore()
export const parts = [Inkspace, useEditor, VueInkspace, InkspaceCanvasElement]
`,
)
await Bun.write(
  join(app, 'tsconfig.json'),
  JSON.stringify({
    compilerOptions: {
      target: 'ES2022',
      module: 'ESNext',
      moduleResolution: 'Bundler',
      lib: ['ES2023', 'DOM', 'DOM.Iterable'],
      strict: true,
      noEmit: true,
      skipLibCheck: false,
      types: [],
    },
    files: ['types.ts'],
  }),
)

await Bun.write(
  join(app, 'bun-packages.ts'),
  `const server = await import('@inkspace/server')
const mcp = await import('@inkspace/mcp')
if (typeof server.createInkspaceServer !== 'function') throw new Error('@inkspace/server: createInkspaceServer missing')
if (typeof server.createAIRoute !== 'function') throw new Error('@inkspace/server: createAIRoute missing')
if (typeof mcp.createMcpServer !== 'function') throw new Error('@inkspace/mcp: createMcpServer missing')
const svelte = await Bun.file(import.meta.resolve('@inkspace/svelte/Inkspace.svelte').replace('file://', '')).exists()
if (!svelte) throw new Error('@inkspace/svelte: Inkspace.svelte missing')
`,
)

async function check(label: string, fn: () => Promise<unknown>) {
  try {
    await fn()
    console.log(`✓ ${label}`)
  } catch (e: any) {
    fail(`${label}\n${e?.stderr?.toString?.() || e?.stdout?.toString?.() || e?.message || e}`)
  }
}

await check('installed the packed packages into a fresh app', () => $`bun install --no-save`.cwd(app).quiet())

await check('bundled the browser packages for the browser', async () => {
  const result = await Bun.build({ entrypoints: [join(app, 'browser.ts')], outdir: join(app, 'out'), target: 'browser' })
  if (!result.success) throw new Error(result.logs.join('\n'))
  // The browser must get dist/, not the TypeScript source shipped for Bun.
  const js = await result.outputs.find((o) => o.path.endsWith('.js'))!.text()
  if (/node_modules\/@inkspace\/[a-z]+\/src\//.test(js)) throw new Error('the bundle pulled in src/ instead of dist/')
  const copies = yjsCopies(js)
  if (copies !== 1) throw new Error(`the app has ${copies} copies of yjs; it must have exactly one`)
})

await check('type-checked an app against the published .d.ts files', () => $`${process.execPath} ${join(app, 'node_modules/.bin/tsc')} -p ${app}`.cwd(app).quiet())

await check('imported @inkspace/server, @inkspace/mcp and @inkspace/svelte under Bun', () => $`bun bun-packages.ts`.cwd(app).quiet())

if (keep) console.log(`kept ${work}`)
else await rm(work, { recursive: true, force: true })

if (failures) {
  console.error(`\n${failures} problem${failures === 1 ? '' : 's'} found; nothing should be published until they're fixed.`)
  process.exit(1)
}
console.log(`\nAll ${PACKAGES.length} packages look right (version ${[...new Set(Object.values(versions))].join(', ')}).`)
