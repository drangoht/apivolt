import { Hono } from 'hono'
import { z } from 'zod'
import { buildDefaultConfig } from '../defaults/default-config.js'
import type { ProjectStore } from '../projects/store.js'
import { downloadSpec, SpecUrlError, type FetchSpecText } from '../spec/fetch-spec.js'
import { importSpec } from '../spec/import-spec.js'
import { errorResponse, jsonError, limitBody, readJsonBody, type Redact } from './errors.js'

export const FROM_URL_MAX_BYTES = 4 * 1024

const FromUrlBodySchema = z.strictObject({
  url: z.string().trim().min(1).max(2000),
  name: z.string().trim().min(1).max(200).optional(),
})

/** Nom par défaut : titre de la spec, sinon nom d'hôte. */
function defaultName(title: unknown, url: URL): string {
  const fromTitle = typeof title === 'string' ? title.trim().slice(0, 200) : ''
  return fromTitle || url.hostname
}

/**
 * Nouveau projet depuis l'URL d'une spec : le serveur la télécharge (le navigateur serait bloqué par CORS sur la
 * plupart des sites). Surface SSRF : route montée en mode local seulement (absente en démo), téléchargement gardé.
 */
export function specUrlRoutes(store: ProjectStore, fetchSpec: FetchSpecText, redact: Redact): Hono {
  const routes = new Hono()

  routes.post('/projects/from-url', limitBody(FROM_URL_MAX_BYTES), async (c) => {
    const body = await readJsonBody(c)
    if (!body.ok) return jsonError(c, 400, 'Corps de requête : JSON invalide.')
    const input = FromUrlBodySchema.safeParse(body.value)
    if (!input.success) {
      const details = input.error.issues.map((i) => `${i.path.join('.') || '(racine)'} : ${i.message}`)
      return jsonError(c, 400, `Import refusé : ${details.join(' ; ')}`, details)
    }
    try {
      const { text, url } = await downloadSpec(input.data.url, fetchSpec)
      const spec = await importSpec(text)
      const name = input.data.name ?? defaultName(spec.info?.title, url)
      const id = await store.create(name, spec, buildDefaultConfig(spec, name, { specUrl: url }))
      return c.json({ id }, 201)
    } catch (err) {
      if (err instanceof SpecUrlError) return jsonError(c, err.status, err.message)
      return errorResponse(c, err, redact)
    }
  })

  return routes
}
