import { Hono } from 'hono'
import { z } from 'zod'
import { LlmAbortedError, LlmCallError, type LlmCaller } from '../llm/client.js'
import { MAX_ATTEMPTS, RETOUCH_BUDGET_MS, retouchConfig } from '../llm/retouch.js'
import type { ProjectStore } from '../projects/store.js'
import { errorResponse, jsonError, limitBody, readJsonBody, type Redact } from './errors.js'

export const RETOUCH_MAX_BYTES = 16 * 1024

const RetouchBodySchema = z.strictObject({
  instruction: z.string().trim().min(1).max(2000),
  page: z.string().min(1).max(200).optional(),
})

/**
 * Routes LLM, montées sous `/api` en mode local seulement (en démo, elles n'existent pas : 404).
 * `llm` absent : modèle non configuré (statut `available: false`, retouche 503).
 */
export type LlmRoutesOptions = {
  llm: LlmCaller | undefined
  model: string | undefined
  /** Budget total d'une retouche (180 s par défaut ; réduit dans les tests). */
  budgetMs?: number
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

  return routes
}
