import { isDeepStrictEqual } from 'node:util'
import { Hono, type Context } from 'hono'
import { z } from 'zod'
import { checkConfigConsistency } from '../../shared/config-checks.js'
import { parseConfig, type ApivoltConfig } from '../../shared/config-schema.js'
import type { OpenApiDoc } from '../../shared/operations.js'
import { buildDefaultConfig } from '../defaults/default-config.js'
import type { ProjectStore } from '../projects/store.js'
import { importSpec } from '../spec/import-spec.js'
import { errorResponse, jsonError, limitBody, MB, readJsonBody, type Redact } from './errors.js'

/** Spec ≤ 5 Mo + enveloppe JSON. */
const CREATE_MAX_BYTES = 6 * MB
const CONFIG_MAX_BYTES = 2 * MB
export const MANUAL_HEADER = 'X-Apivolt-Manual'

const CreateBodySchema = z.strictObject({ name: z.string().trim().min(1).max(200), spec: z.string().min(1) })
const RestoreBodySchema = z.strictObject({ version: z.string().min(1).max(100) })

const BROKEN_PROJECT = 'Projet illisible ou incomplet : ouvrez-le pour voir le détail.'
const INVALID_JSON = 'Corps de requête : JSON invalide.'

function zodMessages(error: z.ZodError): string[] {
  return error.issues.map((i) => `${i.path.join('.') || '(racine)'} : ${i.message}`)
}

/** `api` ou `auth` diffèrent : changement réservé à une action manuelle explicite. */
function touchesSensitive(next: ApivoltConfig, current: ApivoltConfig | undefined): boolean {
  if (current === undefined) return true
  return !isDeepStrictEqual(next.api, current.api) || !isDeepStrictEqual(next.auth, current.auth)
}

const isManual = (c: Context) => c.req.header(MANUAL_HEADER) === '1'

function manualRequired(c: Context) {
  return jsonError(c, 400, `Modifier api ou auth demande une modification manuelle (en-tête ${MANUAL_HEADER}: 1).`)
}

/** Schéma puis cohérence avec la spec : `{ config }` si valide, sinon `{ problems }`. */
function validateConfig(raw: unknown, spec: OpenApiDoc): { config: ApivoltConfig } | { problems: string[] } {
  const parsed = parseConfig(raw)
  if (!parsed.ok) return { problems: parsed.errors }
  const problems = checkConfigConsistency(parsed.config, spec)
  return problems.length > 0 ? { problems } : { config: parsed.config }
}

function invalidConfig(c: Context, label: string, problems: string[]) {
  return jsonError(c, 400, `${label} : ${problems.join(' ; ')}`, problems)
}

export function projectRoutes(store: ProjectStore, redact: Redact): Hono {
  const routes = new Hono()

  routes.get('/', async (c) => {
    const list = await store.list()
    // Le message brut (texte du système de fichiers) reste côté serveur : GET /:id donne le détail nettoyé.
    return c.json(list.map((p) => (p.error === undefined ? p : { id: p.id, name: p.name, error: BROKEN_PROJECT })))
  })

  routes.post('/', limitBody(CREATE_MAX_BYTES), async (c) => {
    const body = await readJsonBody(c)
    if (!body.ok) return jsonError(c, 400, INVALID_JSON)
    const input = CreateBodySchema.safeParse(body.value)
    if (!input.success) {
      const details = zodMessages(input.error)
      return jsonError(c, 400, `Création refusée : ${details.join(' ; ')}`, details)
    }
    try {
      const spec = await importSpec(input.data.spec)
      const id = await store.create(input.data.name, spec, buildDefaultConfig(spec, input.data.name))
      return c.json({ id }, 201)
    } catch (err) {
      return errorResponse(c, err, redact)
    }
  })

  routes.get('/:id', async (c) => {
    try {
      const project = await store.get(c.req.param('id'))
      return c.json({ spec: project.spec, config: project.config })
    } catch (err) {
      return errorResponse(c, err, redact)
    }
  })

  routes.put('/:id/config', limitBody(CONFIG_MAX_BYTES), async (c) => {
    const body = await readJsonBody(c)
    if (!body.ok) return jsonError(c, 400, INVALID_JSON)
    try {
      const id = c.req.param('id')
      const current = await store.get(id)
      const result = validateConfig(body.value, current.spec)
      if ('problems' in result) return invalidConfig(c, 'Configuration refusée', result.problems)
      const { config } = result
      // `api` et `auth` ne changent que sur une action manuelle explicite (jamais par une retouche du LLM).
      if (touchesSensitive(config, current.config) && !isManual(c)) return manualRequired(c)
      await store.saveConfig(id, config)
      return c.json({ ok: true })
    } catch (err) {
      return errorResponse(c, err, redact)
    }
  })

  routes.get('/:id/history', async (c) => {
    try {
      return c.json({ versions: await store.history(c.req.param('id')) })
    } catch (err) {
      return errorResponse(c, err, redact)
    }
  })

  routes.post('/:id/restore', limitBody(CONFIG_MAX_BYTES), async (c) => {
    const body = await readJsonBody(c)
    if (!body.ok) return jsonError(c, 400, INVALID_JSON)
    const input = RestoreBodySchema.safeParse(body.value)
    if (!input.success) return jsonError(c, 400, `Restauration refusée : ${zodMessages(input.error).join(' ; ')}`)
    try {
      const id = c.req.param('id')
      // Spec seule : la restauration doit rester possible quand l'apivolt.json courant est cassé.
      const spec = await store.getSpec(id)
      const version = await store.readVersion(id, input.data.version)
      const result = validateConfig(version, spec)
      if ('problems' in result) return invalidConfig(c, 'Version incohérente avec la spec', result.problems)
      // Une version de l'historique (ou un history/*.json d'un dossier partagé) ne doit pas changer d'hôte ou
      // d'authentification en silence : même règle que PUT config. Config courante illisible : traitée comme différente.
      let current: ApivoltConfig | undefined
      try {
        current = (await store.get(id)).config
      } catch {
        current = undefined
      }
      if (touchesSensitive(result.config, current) && !isManual(c)) return manualRequired(c)
      await store.restore(id, input.data.version)
      return c.json({ ok: true })
    } catch (err) {
      return errorResponse(c, err, redact)
    }
  })

  return routes
}
