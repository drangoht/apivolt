import { serve } from '@hono/node-server'
import { fileURLToPath } from 'node:url'
import { createApp } from './app.js'
import { devPort, devToken, VITE_DEV_PORT } from './dev-support.js'

// `npm run dev` : vrai serveur en mode local, sans client compilé (Vite le sert sur 5173 et relaie /api ici).
const repoRoot = fileURLToPath(new URL('../../', import.meta.url))
const port = devPort(process.env)
const app = createApp({
  mode: 'local',
  projectsDir: 'apivolt-projects',
  host: '127.0.0.1',
  port,
  token: devToken(repoRoot),
})
serve({ fetch: app.fetch, hostname: '127.0.0.1', port })
console.log(`API de développement sur 127.0.0.1:${port}.`)
console.log(`Interface : http://localhost:${VITE_DEV_PORT} (le proxy Vite ajoute le jeton de développement).`)
