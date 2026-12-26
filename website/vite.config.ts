import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import { sitePlugin, DOCS } from './site-plugin.ts'

const root = fileURLToPath(new URL('.', import.meta.url))

export default defineConfig({
  root,
  plugins: [sitePlugin(root)],
  resolve: {
    // Dogfood the SDK from source, so the site always shows the current canvas.
    alias: [{ find: /^@inkspace\/core$/, replacement: resolve(root, '../packages/core/src/index.ts') }],
    dedupe: ['yjs'],
  },
  optimizeDeps: { exclude: ['yjs', 'y-protocols', 'lib0'] },
  server: {
    host: process.env.WEBSITE_HOST ?? '127.0.0.1',
    port: Number(process.env.WEBSITE_PORT ?? 8001),
    strictPort: true,
    watch: { usePolling: !!process.env.CHOKIDAR_USEPOLLING },
    fs: { allow: [resolve(root, '..')] },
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
      },
    },
  },
})
