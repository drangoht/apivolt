import { serveStatic } from '@hono/node-server/serve-static'
import { Hono, type Context } from 'hono'
import { demoHostGuard, demoProjectRoutes, demoSecurityHeaders } from './demo/demo-mode.js'
import { createLlmClient, llmBudgetMs, type LlmCaller } from './llm/client.js'
import { createDocsFetcher, type FetchPage } from './llm/crawl.js'
import type { ServerOptions } from './options.js'
import { ProjectStore } from './projects/store.js'
import { relayFetch, type RelayFetchOptions } from './relay/fetch.js'
import { jsonError, makeRedactor } from './routes/errors.js'
import { llmRoutes } from './routes/llm.js'
import { projectRoutes } from './routes/projects.js'
import { relayRoutes } from './routes/relay.js'
import { specUrlRoutes } from './routes/spec-url.js'
import { createSpecFetcher, type FetchSpecText } from './spec/fetch-spec.js'
import { localGuard } from './security/local-guard.js'
import { clientIp, concurrencyLimit, rateLimit } from './security/rate-limit.js'
import { isReadOperation } from '../shared/operations.js'

/** Mode démo : appels de relais par minute et par IP, appels simultanés au total, taille maximale d'une réponse. */
export const DEMO_RELAY_PER_MINUTE = 20
export const DEMO_RELAY_CONCURRENCY = 8
export const DEMO_RELAY_MAX_BYTES = 1024 * 1024

/** Dépendances injectables (tests) et emplacement du client compilé. */
export type AppDeps = {
  relayFetch?: typeof relayFetch
  /** Remplace le client construit depuis `options.llm` (tests). */
  llmCaller?: LlmCaller
  /** Budget total d'un travail du modèle (retouche, spec depuis une documentation) en ms (tests). */
  retouchBudgetMs?: number
  /** Remplace le téléchargement gardé des pages de documentation (tests). */
  docsFetchPage?: FetchPage
  /** Remplace le téléchargement gardé d'une spec par URL (tests). */
  specFetch?: FetchSpecText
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

  let fetchOptions: RelayFetchOptions
  let allowOperation: ((projectId: string, operation: string) => boolean) | undefined
  const demo = options.demo
  if (options.mode === 'local') {
    if (!options.token) throw new Error('Mode local : jeton de session obligatoire.')
    app.use('*', localGuard(options.token, { port: options.port, inDocker: options.inDocker ?? false }))
    fetchOptions = { blockPrivate: false }
  } else {
    // Mode démo : public, sans compte. Pas de jeton, mais hôte imposé, limite de débit et liste blanche figée.
    if (!options.publicHost) throw new Error('Mode démo : hôte public (APIVOLT_PUBLIC_HOST) obligatoire.')
    if (!demo) throw new Error('Mode démo : projets de démo non chargés.')
    app.use('*', demoSecurityHeaders())
    app.use('*', demoHostGuard(options.publicHost))
    const trustProxy = options.trustProxy ?? false
    const keyOf = (c: Context) => clientIp(c, trustProxy)
    app.use('/api/*', rateLimit({ windowMs: 60_000, max: 60, keyOf }))
    // Relais : limite par IP plus stricte, puis plafond global d'appels simultanés (503 immédiat, aucune file) et
    // réponses bornées à 1 Mo, pour que la démo ne tire pas des centaines de Mo par minute sur les API cibles.
    app.use('/api/relay', rateLimit({ windowMs: 60_000, max: DEMO_RELAY_PER_MINUTE, keyOf }))
    app.use('/api/relay', concurrencyLimit({ max: DEMO_RELAY_CONCURRENCY, retryAfterSec: 5 }))
    fetchOptions = { blockPrivate: true, allowHosts: demo.allowHosts, maxBytes: DEMO_RELAY_MAX_BYTES }
    allowOperation = (projectId, operation) =>
      isReadOperation(operation) && (demo.operations.get(projectId)?.has(operation) ?? false)
  }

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
          // Budget total : 1,5 fois le délai d'un appel (180 s par défaut, plus si timeoutSeconds est réglé).
          budgetMs: deps.retouchBudgetMs ?? llmBudgetMs(options.llm),
        },
        redact,
      ),
    )
    // Mode local : la spec peut être sur le réseau privé (route absente en démo).
    app.route('/api', specUrlRoutes(store, deps.specFetch ?? createSpecFetcher({ blockPrivate: false }), redact))
  }
  if (options.mode === 'demo' && demo) app.route('/api/projects', demoProjectRoutes(demo))
  app.route('/api/projects', projectRoutes(store, redact))
  app.route('/api/relay', relayRoutes(store, fetchOptions, deps.relayFetch ?? relayFetch, redact, allowOperation))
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
