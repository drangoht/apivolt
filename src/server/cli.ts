#!/usr/bin/env node
import { serve } from '@hono/node-server'
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApp } from './app.js'
import { openBrowser } from './open-browser.js'
import { loadOptions, OptionsError, type CliOptions } from './options.js'

const USAGE = `Utilisation : apivolt [dossier] [--port n] [--no-open]

  dossier     dossier des projets (défaut : ./apivolt-projects, créé s'il manque)
  --port n    port d'écoute (défaut : 4317, ou APIVOLT_PORT)
  --no-open   ne pas ouvrir le navigateur

Variables : APIVOLT_MODE (local|demo), APIVOLT_PORT, APIVOLT_IN_DOCKER=1 (écoute 0.0.0.0).`

async function main(argv: string[]): Promise<void> {
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log(USAGE)
    return
  }
  let options: CliOptions
  try {
    options = loadOptions(argv, process.env)
  } catch (err) {
    if (err instanceof OptionsError) {
      console.error(`${err.message}\n\n${USAGE}`)
      process.exitCode = 2
      return
    }
    throw err
  }

  const projectsDir = path.resolve(options.projectsDir)
  if (options.mode === 'local') await mkdir(projectsDir, { recursive: true })

  // Jeton de session : nouveau à chaque lancement, jamais écrit sur disque.
  const token = options.mode === 'local' ? randomBytes(24).toString('base64url') : undefined
  const clientDir = fileURLToPath(new URL('../client', import.meta.url))
  const hasClient = existsSync(path.join(clientDir, 'index.html'))
  const app = createApp({ ...options, projectsDir, token }, hasClient ? { clientDir } : {})

  const server = serve({ fetch: app.fetch, hostname: options.host, port: options.port }, () => {
    const url = token ? `http://127.0.0.1:${options.port}/?token=${token}` : `http://127.0.0.1:${options.port}/`
    console.log(`Apivolt (mode ${options.mode}) — projets : ${projectsDir}`)
    if (!hasClient) console.log('Interface non compilée : lancez « npm run build ».')
    console.log(`Ouvrez : ${url}`)
    if (options.open && token && !openBrowser(url)) console.log('Ouverture automatique impossible : copiez le lien.')
  })
  server.on('error', (err: NodeJS.ErrnoException) => {
    console.error(
      err.code === 'EADDRINUSE'
        ? `Le port ${options.port} est déjà utilisé : relancez avec --port <autre port>.`
        : `Démarrage impossible : ${err.code ?? err.message}`,
    )
    process.exit(1)
  })
  const stop = () => server.close(() => process.exit(0))
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
}

main(process.argv.slice(2)).catch((err: unknown) => {
  console.error(`Erreur : ${err instanceof Error ? err.message : String(err)}`)
  process.exit(1)
})
