import { serveStatic } from '@hono/node-server/serve-static'
import { Hono } from 'hono'
import { createLlmClient, type LlmCaller } from './llm/client.js'
import { createDocsFetcher, type FetchPage } from './llm/crawl.js'
import type { ServerOptions } from './options.js'
import { ProjectStore } from './projects/store.js'
import { relayFetch, type RelayFetchOptions } from './relay/fetch.js'
import { jsonError, makeRedactor } from './routes/errors.js'
import { llmRoutes } from './routes/llm.js'
import { projectRoutes } from './routes/projects.js'
import { relayRoutes } from './routes/relay.js'
import { localGuard } from './security/local-guard.js'

/** Dépendances injectables (tests) et emplacement du client compilé. */
export type AppDeps = {
  relayFetch?: typeof relayFetch
  /** Remplace le client construit depuis `options.llm` (tests). */
  llmCaller?: LlmCaller
  /** Budget total d'un travail du modèle (retouche, spec depuis une documentation) en ms (tests). */
  retouchBudgetMs?: number
  /** Remplace le téléchargement gardé des pages de documentation (tests). */
  docsFetchPage?: FetchPage
  /** Dossier `dist/client` (absolu) ; sans lui, aucun fichier statique n'est servi. */
  clientDir?: string
}

export function createApp(options: ServerOptions, deps: AppDeps = {}): Hono {
  const app = new Hono()
  const redact = makeRedactor(options.projectsDir)
  const store = new ProjectStore(options.projectsDir, { readOnly: options.mode === 'demo' })

  app.use('*', async (c, next) => {
    await next()
    c.header('X-Content-Type-Options', 'nosniff')
    c.header('X-Frame-Options', 'DENY')
  })

  if (options.mode === 'local') {
    if (!options.token) throw new Error('Mode local : jeton de session obligatoire.')
    app.use('*', localGuard(options.token, { port: options.port, inDocker: options.inDocker ?? false }))
  }

  const fetchOptions: RelayFetchOptions =
    options.mode === 'demo'
      ? { blockPrivate: true, ...(options.allowHosts ? { allowHosts: options.allowHosts } : {}) }
      : { blockPrivate: false }

  app.get('/api/health', (c) => c.json({ ok: true }))
  app.get('/api/mode', (c) => c.json({ mode: options.mode }))
  if (options.mode === 'local') {
    // Mode démo : aucun appel LLM, les routes n'existent pas (404).
    const llm = deps.llmCaller ?? (options.llm ? createLlmClient(options.llm) : undefined)
    app.route(
      '/api',
      llmRoutes(
        store,
        {
          llm,
          model: options.llm?.model,
          // Mode local : la documentation peut être sur le réseau privé (le mode démo n'a pas cette route).
          fetchPage: deps.docsFetchPage ?? createDocsFetcher({ blockPrivate: false }),
          ...(deps.retouchBudgetMs ? { budgetMs: deps.retouchBudgetMs } : {}),
        },
        redact,
      ),
    )
  }
  app.route('/api/projects', projectRoutes(store, redact))
  app.route('/api/relay', relayRoutes(store, fetchOptions, deps.relayFetch ?? relayFetch, redact))
  app.all('/api/*', (c) => jsonError(c, 404, 'Route inconnue.'))

  if (deps.clientDir) {
    const root = deps.clientDir
    app.use('*', serveStatic({ root }))
    // Application monopage : toute autre page GET renvoie index.html (le routage se fait dans le navigateur).
    app.get('*', serveStatic({ root, path: 'index.html' }))
  }

  app.notFound((c) => jsonError(c, 404, 'Introuvable.'))
  app.onError((err, c) => {
    // Journal local : nom et message nettoyé seulement (jamais d'identifiant : aucune route n'en met dans une erreur).
    console.error(`[apivolt] ${err.name} : ${redact(err.message)}`)
    return jsonError(c, 500, 'Erreur interne du serveur.')
  })
  return app
}
