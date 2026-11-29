import { Hono } from 'hono'
import { z } from 'zod'
import { LlmAbortedError, LlmCallError, type LlmCaller } from '../llm/client.js'
import {
  crawlDocs,
  DocsContentError,
  DocsSpecError,
  DocsUrlError,
  parseDocsUrl,
  specFromDocs,
  type CrawlLimits,
  type FetchPage,
} from '../llm/crawl.js'
import { MAX_ATTEMPTS, RETOUCH_BUDGET_MS, retouchConfig } from '../llm/retouch.js'
import { buildDefaultConfig } from '../defaults/default-config.js'
import type { ProjectStore } from '../projects/store.js'
import { errorResponse, jsonError, limitBody, readJsonBody, type Redact } from './errors.js'

export const RETOUCH_MAX_BYTES = 16 * 1024
export const FROM_DOCS_MAX_BYTES = 4 * 1024

const RetouchBodySchema = z.strictObject({
  instruction: z.string().trim().min(1).max(2000),
  page: z.string().min(1).max(200).optional(),
})

const FromDocsBodySchema = z.strictObject({
  url: z.string().trim().min(1).max(2000),
  name: z.string().trim().min(1).max(200),
})

function originOf(url: string): string | undefined {
  try {
    return new URL(url).origin
  } catch {
    return undefined
  }
}

/** Avertissement si l'API (serveur choisi par le modèle) n'est pas sur l'origine de la documentation. */
export function originWarning(baseUrl: string, docsUrl: string): string | undefined {
  const api = originOf(baseUrl)
  const docs = originOf(docsUrl)
  if (api !== undefined && api === docs) return undefined
  return (
    `Attention : la spec générée envoie les appels (et vos identifiants) à ${api ?? baseUrl}, ` +
    `pas à l’origine de la documentation (${docs ?? docsUrl}). Vérifiez cette adresse avant de saisir un identifiant.`
  )
}

/**
 * Routes LLM, montées sous `/api` en mode local seulement (en démo, elles n'existent pas : 404).
 * `llm` absent : modèle non configuré (statut `available: false`, retouche 503).
 */
export type LlmRoutesOptions = {
  llm: LlmCaller | undefined
  model: string | undefined
  /** Budget total d'un travail du modèle : retouche ou spec depuis une documentation (180 s par défaut). */
  budgetMs?: number
  /** Téléchargement des pages de documentation (gardé en production, site en mémoire dans les tests). */
  fetchPage: FetchPage
  crawlLimits?: CrawlLimits
}

export function llmRoutes(store: ProjectStore, options: LlmRoutesOptions, redact: Redact) {
  const { llm, model } = options
  const budgetMs = options.budgetMs ?? RETOUCH_BUDGET_MS
  const routes = new Hono()

  // Jamais la clé ni l'URL du fournisseur : disponibilité et nom du modèle seulement.
  routes.get('/llm/status', (c) =>
    c.json(llm ? { available: true, ...(model ? { model } : {}) } : { available: false }),
  )

  routes.post('/projects/:id/retouch', limitBody(RETOUCH_MAX_BYTES), async (c) => {
    const body = await readJsonBody(c)
    if (!body.ok) return jsonError(c, 400, 'Corps de requête : JSON invalide.')
    const input = RetouchBodySchema.safeParse(body.value)
    if (!input.success) {
      const details = input.error.issues.map((i) => `${i.path.join('.') || '(racine)'} : ${i.message}`)
      return jsonError(c, 400, `Retouche refusée : ${details.join(' ; ')}`, details)
    }
    try {
      const project = await store.get(c.req.param('id'))
      const { instruction, page } = input.data
      if (page !== undefined && !project.config.pages.some((p) => p.id === page)) {
        return jsonError(c, 400, `Retouche refusée : page "${page}" inconnue.`)
      }
      if (!llm) {
        return jsonError(c, 503, 'Aucun modèle configuré (APIVOLT_LLM_MODEL ou ~/.apivolt/settings.json).')
      }
      const result = await retouchConfig(
        { spec: project.spec, config: project.config, instruction, ...(page !== undefined ? { page } : {}) },
        llm,
        // Client HTTP parti : plus aucun appel au modèle n'est lancé ni attendu.
        { signal: c.req.raw.signal, budgetMs },
      )
      // Proposition seulement : l'enregistrement passe par PUT config après acceptation par l'utilisateur.
      if (result.ok) return c.json({ config: result.config })
      return jsonError(
        c,
        422,
        `Le modèle n’a pas produit de configuration valide en ${MAX_ATTEMPTS} tentatives ; la configuration actuelle est inchangée.`,
        result.errors.map(redact),
      )
    } catch (err) {
      if (err instanceof LlmCallError) return jsonError(c, 502, err.message)
      if (err instanceof LlmAbortedError) {
        return err.reason === 'timeout'
          ? jsonError(c, 504, `Délai total de la retouche dépassé (${Math.round(budgetMs / 1000)} s) ; la configuration actuelle est inchangée.`)
          : jsonError(c, 408, 'Retouche interrompue.')
      }
      return errorResponse(c, err, redact)
    }
  })

  // Spec depuis une documentation : le serveur télécharge l'URL donnée et les pages liées (même origine, même dossier).
  // Surface SSRF : route absente en démo ; en local, téléchargement gardé et borné (cf. crawl.ts).
  routes.post('/projects/from-docs', limitBody(FROM_DOCS_MAX_BYTES), async (c) => {
    const body = await readJsonBody(c)
    if (!body.ok) return jsonError(c, 400, 'Corps de requête : JSON invalide.')
    const input = FromDocsBodySchema.safeParse(body.value)
    if (!input.success) {
      const details = input.error.issues.map((i) => `${i.path.join('.') || '(racine)'} : ${i.message}`)
      return jsonError(c, 400, `Import refusé : ${details.join(' ; ')}`, details)
    }
    const { url, name } = input.data
    try {
      parseDocsUrl(url)
      if (!llm) {
        return jsonError(c, 503, 'Aucun modèle configuré (APIVOLT_LLM_MODEL ou ~/.apivolt/settings.json).')
      }
      const signal = c.req.raw.signal
      const text = await crawlDocs(url, options.fetchPage, options.crawlLimits, { signal })
      const spec = await specFromDocs(text, llm, { signal, budgetMs })
      const config = buildDefaultConfig(spec, name)
      const id = await store.create(name, spec, config)
      // Le modèle choisit le serveur de la spec : si ce n'est pas l'origine de la documentation, le dire avant que
      // l'utilisateur n'y envoie des identifiants.
      const warning = originWarning(config.api.baseUrl, url)
      return c.json(warning ? { id, warning } : { id }, 201)
    } catch (err) {
      if (err instanceof DocsUrlError) return jsonError(c, 400, err.message)
      if (err instanceof DocsContentError) return jsonError(c, 422, err.message)
      if (err instanceof DocsSpecError) return jsonError(c, 422, err.message, err.details.map(redact))
      if (err instanceof LlmCallError) return jsonError(c, 502, err.message)
      if (err instanceof LlmAbortedError) {
        return err.reason === 'timeout'
          ? jsonError(c, 504, `Délai total de la génération de la spec dépassé (${Math.round(budgetMs / 1000)} s) ; aucun projet n’a été créé.`)
          : jsonError(c, 408, 'Import interrompu.')
      }
      return errorResponse(c, err, redact)
    }
  })

  return routes
}
