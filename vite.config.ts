import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'

const clientRoot = fileURLToPath(new URL('./src/client', import.meta.url))
const outDir = fileURLToPath(new URL('./dist/client', import.meta.url))

export default defineConfig({
  root: clientRoot,
  plugins: [react()],
  build: { outDir, emptyOutDir: true },
  server: {
    port: 5173,
    proxy: { '/api': 'http://127.0.0.1:8787' },
  },
})
