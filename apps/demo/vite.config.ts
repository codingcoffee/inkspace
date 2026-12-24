import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import vue from '@vitejs/plugin-vue'
import { svelte } from '@sveltejs/vite-plugin-svelte'

const root = fileURLToPath(new URL('.', import.meta.url))
const pkg = (p: string) => resolve(root, '../../packages', p)
const server = process.env.INKSPACE_SERVER_URL ?? 'http://127.0.0.1:8787'

export default defineConfig({
  root,
  // The SDK is imported from source so edits to packages/* reload live.
  resolve: {
    alias: [
      { find: /^@inkspace\/core$/, replacement: pkg('core/src/index.ts') },
      { find: /^@inkspace\/react$/, replacement: pkg('react/src/index.tsx') },
      { find: /^@inkspace\/vue$/, replacement: pkg('vue/src/index.ts') },
      { find: /^@inkspace\/svelte$/, replacement: pkg('svelte/src/index.ts') },
      { find: /^@inkspace\/element$/, replacement: pkg('element/src/index.ts') },
    ],
    dedupe: ['react', 'react-dom', 'vue', 'svelte', 'yjs'],
  },
  // Yjs must be a single module instance: serve it and its protocol helpers
  // as-is rather than pre-bundling a second copy into y-protocols.
  optimizeDeps: { exclude: ['yjs', 'y-protocols', 'lib0'] },
  plugins: [react({ include: /\.tsx$/ }), vue(), svelte()],
  server: {
    // Local only by default; containers set DEMO_HOST=0.0.0.0.
    host: process.env.DEMO_HOST ?? '127.0.0.1',
    port: Number(process.env.DEMO_PORT ?? 8000),
    strictPort: true,
    // Extra host names to answer to, e.g. behind a reverse proxy: DEMO_ALLOWED_HOSTS=inkspace.example.com
    allowedHosts: process.env.DEMO_ALLOWED_HOSTS?.split(',').map((h) => h.trim()).filter(Boolean),
    watch: { usePolling: !!process.env.CHOKIDAR_USEPOLLING },
    fs: { allow: [resolve(root, '../..')] },
    proxy: {
      '/api': { target: server, changeOrigin: false },
      '/mcp': { target: server, changeOrigin: false },
      '/sync': { target: server.replace(/^http/, 'ws'), ws: true },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        index: resolve(root, 'index.html'),
        html: resolve(root, 'html/index.html'),
        react: resolve(root, 'react/index.html'),
        vue: resolve(root, 'vue/index.html'),
        svelte: resolve(root, 'svelte/index.html'),
        element: resolve(root, 'element/index.html'),
      },
    },
  },
})
