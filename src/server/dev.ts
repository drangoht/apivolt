import { serve } from '@hono/node-server'
import { createApp } from './app.js'

// Serveur de développement minimal ; remplacé par le vrai point d'entrée (cli.ts) plus tard.
const port = 8787
serve({ fetch: createApp({ mode: 'local', projectsDir: 'apivolt-projects', host: '127.0.0.1', port }).fetch, hostname: '127.0.0.1', port })
console.log(`Serveur de développement : http://127.0.0.1:${port}`)
