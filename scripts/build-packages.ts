#!/usr/bin/env bun
/**
 * Builds the publishable packages into packages/<name>/dist:
 *
 *   core, react, vue, element   ESM JavaScript + .d.ts types (+ core's style.css,
 *                               element's single-file <script> bundle)
 *   svelte                      ships its source; Svelte tooling compiles it
 *   server, mcp                 ship their source; they run on Bun
 *
 * Every package also gets a copy of the root LICENSE (gitignored).
 *
 *   bun scripts/build-packages.ts
 */
import { copyFile, rm } from 'node:fs/promises'
import { resolve } from 'node:path'

const root = resolve(import.meta.dir, '..')
const pkg = (name: string, ...rest: string[]) => resolve(root, 'packages', name, ...rest)
const tsc = resolve(root, 'node_modules/.bin/tsc')

const ALL = ['core', 'element', 'react', 'vue', 'svelte', 'mcp', 'server']

/** Dependencies and peers stay imports, so apps share one copy of yjs, react, vue, @inkspace/core… */
async function externals(name: string): Promise<string[]> {
  const manifest = await Bun.file(pkg(name, 'package.json')).json()
  const names = Object.keys({ ...manifest.dependencies, ...manifest.peerDependencies })
  // Listed explicitly: `packages: 'external'` alone would follow the monorepo's
  // tsconfig paths and inline @inkspace/core's source.
  return names.flatMap((n) => [n, `${n}/*`])
}

/** Keeps @inkspace/* and the package's dependencies and peers as imports. Bun applies
 *  the monorepo's tsconfig `paths` before `external`, so without this a path entry
 *  inlines the target: @inkspace/core's source into each adapter, or (0.1.5) a second
 *  copy of yjs into @inkspace/core, which breaks every shape that syncs in. */
function keepExternal(deps: string[]): Bun.BunPlugin {
  const names = deps.filter((d) => !d.endsWith('/*')).map((d) => d.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  const filter = new RegExp(`^(?:@inkspace/|(?:${names.join('|') || '(?!)'})(?:/|$))`)
  return {
    name: 'keep-external',
    setup(build) {
      build.onResolve({ filter }, (args) => ({ path: args.path, external: true }))
    },
  }
}

/** One file can't fetch languages on demand, so the <script> bundle shows code plain
 *  instead of carrying the highlighter and every grammar. */
const plainCode: Bun.BunPlugin = {
  name: 'plain-code',
  setup(build) {
    build.onLoad({ filter: /markdown\/code-languages\.ts$/ }, () => ({ contents: 'export const loadHighlighter = null\nexport const LANGUAGES = {}', loader: 'js' }))
  },
}

async function bundle(name: string, entrypoints: string[], extra: Partial<Parameters<typeof Bun.build>[0]> = {}) {
  const deps = await externals(name)
  const result = await Bun.build({
    external: deps,
    plugins: [keepExternal(deps)],
    entrypoints: entrypoints.map((e) => pkg(name, e)),
    root: pkg(name, 'src'),
    outdir: pkg(name, 'dist'),
    format: 'esm',
    target: 'browser',
    packages: 'external',
    splitting: entrypoints.length > 1,
    sourcemap: 'linked',
    // react/jsx-runtime, not jsx-dev-runtime
    jsx: { runtime: 'automatic', development: false },
    ...extra,
  })
  if (!result.success) {
    for (const log of result.logs) console.error(log)
    throw new Error(`${name}: bundle failed`)
  }
}

async function types(name: string) {
  const proc = Bun.spawn([process.execPath, tsc, '-p', pkg(name, 'tsconfig.build.json')], { stdout: 'inherit', stderr: 'inherit' })
  if ((await proc.exited) !== 0) throw new Error(`${name}: type declarations failed`)
}

async function step(name: string, fn: () => Promise<void>) {
  const t = performance.now()
  await fn()
  console.log(`✓ ${name} (${Math.round(performance.now() - t)} ms)`)
}

for (const name of ['core', 'element', 'react', 'vue']) await rm(pkg(name, 'dist'), { recursive: true, force: true })

// core first: the adapters' type declarations import its types from dist.
await step('@inkspace/core', async () => {
  await bundle('core', ['src/index.ts', 'src/model/index.ts', 'src/sync/index.ts', 'src/ai/index.ts'])
  await types('core')
  // The styles are injected at runtime; style.css is for apps that prefer a stylesheet.
  const { INKSPACE_CSS } = await import(pkg('core', 'src/editor/styles.css.ts'))
  const { INKSPACE_UI_CSS } = await import(pkg('core', 'src/ui/styles.css.ts'))
  await Bun.write(pkg('core', 'dist/style.css'), `${INKSPACE_CSS}\n${INKSPACE_UI_CSS}\n`)
})

await step('@inkspace/react', async () => {
  await bundle('react', ['src/index.tsx'])
  await types('react')
})

await step('@inkspace/vue', async () => {
  await bundle('vue', ['src/index.ts'])
  await types('vue')
})

await step('@inkspace/element', async () => {
  await bundle('element', ['src/index.ts'])
  await types('element')
  // Everything in one file for a plain <script> tag: window.Inkspace.
  await bundle('element', ['src/iife.ts'], {
    format: 'iife',
    packages: 'bundle',
    external: [],
    plugins: [plainCode],
    minify: true,
    naming: 'inkspace.iife.js',
  })
})

await step('LICENSE', async () => {
  await Promise.all(ALL.map((name) => copyFile(resolve(root, 'LICENSE'), pkg(name, 'LICENSE'))))
})
