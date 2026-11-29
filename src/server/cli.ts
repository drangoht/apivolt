#!/usr/bin/env node
import { serve } from '@hono/node-server'
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApp } from './app.js'
import { loadDemo } from './demo/demo-mode.js'
import { llmTimeoutMs } from './llm/client.js'
import { loadLlmSettingsOrWarn } from './llm/settings.js'
import { openBrowser } from './open-browser.js'
import { dockerLocalWarning, loadOptions, OptionsError, type CliOptions } from './options.js'

const USAGE = `Utilisation : apivolt [dossier] [--port n] [--no-open]

  dossier     dossier des projets (défaut : ./apivolt-projects, créé s'il manque)
  --port n    port d'écoute (défaut : 4317, ou APIVOLT_PORT)
  --no-open   ne pas ouvrir le navigateur

Variables : APIVOLT_MODE (local|demo), APIVOLT_PORT, APIVOLT_IN_DOCKER=1 (écoute 0.0.0.0),
APIVOLT_PROJECTS_DIR (mode local : dossier des projets si aucun n'est passé en argument).
Démo : APIVOLT_PUBLIC_HOST (obligatoire, valeur exacte de l'en-tête Host), APIVOLT_DEMO_DIR (défaut : demo/projects
du paquet), APIVOLT_TRUST_PROXY=1 (IP du client lue dans X-Real-IP, posé par nginx).
LLM (retouches) : APIVOLT_LLM_MODEL, APIVOLT_LLM_BASE_URL, APIVOLT_LLM_API_KEY, ou ~/.apivolt/settings.json.`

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
  // Réglages LLM lus en mode local seulement (la démo n'appelle jamais de modèle). Jamais la clé dans le journal.
  const llm = options.mode === 'local' ? loadLlmSettingsOrWarn(process.env, os.homedir()) : undefined
  // Mode démo : projets lus une fois au démarrage (hôtes autorisés du relais, retouches préparées validées).
  const demo = options.mode === 'demo' ? await loadDemo(projectsDir) : undefined
  if (demo) {
    if (demo.allowHosts.length === 0) console.warn('Mode démo : aucun projet lisible, le relais refusera tout.')
    else console.log(`Mode démo : ${demo.retouches.size} projet(s), hôtes autorisés : ${demo.allowHosts.join(', ')}`)
  }
  const app = createApp(
    { ...options, projectsDir, token, ...(llm ? { llm } : {}), ...(demo ? { demo } : {}) },
    hasClient ? { clientDir } : {},
  )

  const server = serve({ fetch: app.fetch, hostname: options.host, port: options.port }, () => {
    const url = token ? `http://127.0.0.1:${options.port}/?token=${token}` : `http://127.0.0.1:${options.port}/`
    console.log(`Apivolt (mode ${options.mode}) — projets : ${projectsDir}`)
    if (!hasClient) console.log('Interface non compilée : lancez « npm run build ».')
    if (options.mode === 'local') {
      console.log(
        llm
          ? `Modèle LLM : ${llm.model} (délai par appel : ${Math.round(llmTimeoutMs(llm) / 1000)} s)`
          : 'Aucun modèle LLM configuré : retouches désactivées.',
      )
    }
    console.log(`Ouvrez : ${url}`)
    const dockerWarning = dockerLocalWarning(options)
    if (dockerWarning) console.warn(dockerWarning)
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
