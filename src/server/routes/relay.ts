import { Hono } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import { isRelayError, RelayInputSchema, type RelayErrorCode } from '../../shared/relay.js'
import type { ProjectStore } from '../projects/store.js'
import { buildRelayRequest } from '../relay/build-request.js'
import type { relayFetch, RelayFetchOptions } from '../relay/fetch.js'
import { errorResponse, jsonError, limitBody, MB, readJsonBody, type Redact } from './errors.js'

const RELAY_MAX_BODY = 1 * MB

const ERROR_STATUS: Record<RelayErrorCode, ContentfulStatusCode> = {
  FORBIDDEN_HOST: 403,
  TIMEOUT: 504,
  TOO_LARGE: 502,
  NETWORK: 502,
}

export function relayRoutes(store: ProjectStore, fetchOptions: RelayFetchOptions, relay: typeof relayFetch, redact: Redact): Hono {
  const routes = new Hono()

  routes.post('/', limitBody(RELAY_MAX_BODY), async (c) => {
    const body = await readJsonBody(c)
    if (!body.ok) return jsonError(c, 400, 'Corps de requête : JSON invalide.')
    const input = RelayInputSchema.safeParse(body.value)
    if (!input.success) {
      const details = input.error.issues.map((i) => `${i.path.join('.') || '(racine)'} : ${i.message}`)
      return jsonError(c, 400, `Requête de relais invalide : ${details.join(' ; ')}`, details)
    }
    try {
      const project = await store.get(input.data.projectId)
      const request = buildRelayRequest(project, input.data)
      const result = await relay(request, fetchOptions)
      if (isRelayError(result)) return c.json(result, ERROR_STATUS[result.error])
      return c.json(result)
    } catch (err) {
      return errorResponse(c, err, redact)
    }
  })

  return routes
}
