import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import vue from '@vitejs/plugin-vue'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import { sitePlugin, DOCS, PAGES } from './site-plugin.ts'

const root = fileURLToPath(new URL('.', import.meta.url))
const pkg = (p: string) => resolve(root, '../packages', p)
// The inkspace server (sync, REST, MCP, AI) that `bun run dev` starts next to Vite.
const server = process.env.INKSPACE_SERVER_URL ?? 'http://127.0.0.1:8787'
const playground = ['html', 'react', 'vue', 'svelte', 'element']

/**
 * One site: the landing page at /, the framework and comparison pages at /react/ and
 * friends, the docs at /docs/ and the framework playground
 * at /playground/. `bun run dev` serves all of it with live reload on :8000.
 */
export default defineConfig({
  root,
  plugins: [sitePlugin(root), react({ include: /\.tsx$/ }), vue(), svelte()],
  resolve: {
    // Dogfood the SDK from source, so edits to packages/* reload live and the site
    // always shows the current canvas.
    alias: [
      { find: /^@inkspace\/core$/, replacement: pkg('core/src/index.ts') },
      { find: /^@inkspace\/react$/, replacement: pkg('react/src/index.tsx') },
      { find: /^@inkspace\/vue$/, replacement: pkg('vue/src/index.ts') },
      { find: /^@inkspace\/svelte$/, replacement: pkg('svelte/src/index.ts') },
      { find: /^@inkspace\/element$/, replacement: pkg('element/src/index.ts') },
    ],
    dedupe: ['react', 'react-dom', 'vue', 'svelte', 'yjs'],
  },
  // Yjs must be a single module instance: serve it and its protocol helpers as-is
  // rather than pre-bundling a second copy into y-protocols.
  optimizeDeps: { exclude: ['yjs', 'y-protocols', 'lib0'] },
  server: {
    // Local only by default; containers set DEV_HOST=0.0.0.0.
    host: process.env.DEV_HOST ?? '127.0.0.1',
    port: Number(process.env.DEV_PORT ?? 8000),
    strictPort: true,
    // Extra host names to answer to, e.g. behind a reverse proxy: DEV_ALLOWED_HOSTS=inkspace.example.com
    allowedHosts: process.env.DEV_ALLOWED_HOSTS?.split(',').map((h) => h.trim()).filter(Boolean),
    watch: { usePolling: !!process.env.CHOKIDAR_USEPOLLING },
    fs: { allow: [resolve(root, '..')] },
    proxy: {
      '/api': { target: server, changeOrigin: false },
      '/mcp': { target: server, changeOrigin: false },
      '/sync': { target: server.replace(/^http/, 'ws'), ws: true },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    // Fonts and images stay separate files, so the CSP needs no data: fonts.
    assetsInlineLimit: 0,
    rollupOptions: {
      input: {
        main: resolve(root, 'index.html'),
        notFound: resolve(root, '404.html'),
        ...Object.fromEntries(DOCS.map((d) => [`docs-${d.file}`, resolve(root, `.${d.path}index.html`)])),
        ...Object.fromEntries(PAGES.map((p) => [`page-${p.slug}`, resolve(root, p.slug, 'index.html')])),
        playground: resolve(root, 'playground/index.html'),
        ...Object.fromEntries(playground.map((p) => [`playground-${p}`, resolve(root, `playground/${p}/index.html`)])),
      },
    },
  },
})
