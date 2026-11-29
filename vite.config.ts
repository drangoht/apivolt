import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { devPort, devToken, VITE_DEV_PORT } from './src/server/dev-support.js'

const repoRoot = fileURLToPath(new URL('.', import.meta.url))
const clientRoot = fileURLToPath(new URL('./src/client', import.meta.url))
const outDir = fileURLToPath(new URL('./dist/client', import.meta.url))

const apiTarget = `http://127.0.0.1:${devPort(process.env)}`
const viteOrigins = new Set([`http://localhost:${VITE_DEV_PORT}`, `http://127.0.0.1:${VITE_DEV_PORT}`])

export default defineConfig({
  root: clientRoot,
  plugins: [react()],
  build: { outDir, emptyOutDir: true },
  server: {
    port: VITE_DEV_PORT,
    strictPort: true,
    proxy: {
      '/api': {
        target: apiTarget,
        // Host réécrit vers 127.0.0.1:<port> : la garde locale du serveur l'exige.
        changeOrigin: true,
        configure(proxy) {
          proxy.on('proxyReq', (proxyReq, req) => {
            // Seule l'interface servie par Vite voit son Origin traduite ; une autre Origin arrive telle quelle (403).
            const origin = req.headers.origin
            if (origin !== undefined && viteOrigins.has(origin)) proxyReq.setHeader('origin', apiTarget)
            // Jeton ajouté seulement aux requêtes de même origine (ou hors navigateur), jamais à un autre site.
            const site = req.headers['sec-fetch-site']
            if (site === undefined || site === 'same-origin' || site === 'none') {
              proxyReq.setHeader('cookie', `apivolt_token=${devToken(repoRoot)}`)
            } else {
              proxyReq.removeHeader('cookie')
            }
          })
        },
      },
    },
  },
})
