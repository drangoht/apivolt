import type { OpenAPIV3 } from 'openapi-types'
import type { Project } from '../projects/store.js'
import { listOperations } from '../../shared/operations.js'
import type { RelayInput } from '../../shared/relay.js'

export type RelayRequest = { url: URL; method: string; headers: Headers; body?: string }

/** Requête refusée avant tout appel réseau (message sans identifiant, affichable tel quel). */
export class RelayRequestError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'RelayRequestError'
  }
}

const BODY_METHODS = new Set(['POST', 'PUT', 'PATCH'])
/** En-têtes qu'une clé d'API ne doit jamais occuper (contrôle de la connexion, cookies). */
const RESERVED_HEADERS = new Set([
  'host',
  'cookie',
  'content-length',
  'transfer-encoding',
  'connection',
  'keep-alive',
  'upgrade',
  'te',
  'trailer',
  'proxy-authorization',
  'proxy-connection',
  'content-type',
  'accept',
])

/**
 * Construit la requête vers l'API cible à partir de la spec et de la config du projet uniquement : l'URL vient de
 * `api.baseUrl` + le chemin de l'opération déclarée, les paramètres de chemin sont encodés un par un, seuls les
 * paramètres de requête déclarés passent, et l'URL finale doit rester sous `api.baseUrl` (même origine, chemin
 * préfixé segment par segment).
 */
export function buildRelayRequest(project: Project, input: RelayInput): RelayRequest {
  const entry = listOperations(project.spec).find((e) => e.key === input.operation)
  if (!entry) throw new RelayRequestError(`Opération inconnue dans la spec : ${input.operation}`)

  const params = collectParameters(project.spec.paths?.[entry.path], entry.op)

  // --- chemin ----------------------------------------------------------------------------------
  const pathParams = input.pathParams ?? {}
  const builtPath = entry.path.replace(/\{([^}]+)\}/g, (_, name: string) => {
    const value = Object.hasOwn(pathParams, name) ? pathParams[name] : undefined
    if (value === undefined) throw new RelayRequestError(`Paramètre de chemin manquant : ${name}`)
    if (value === '' || value === '.' || value === '..') {
      throw new RelayRequestError(`Valeur refusée pour le paramètre de chemin ${name}`)
    }
    return encodeURIComponent(value)
  })

  const base = new URL(project.config.api.baseUrl)
  if (base.protocol !== 'http:' && base.protocol !== 'https:') {
    throw new RelayRequestError('api.baseUrl doit être en http ou https')
  }
  if (base.username || base.password) throw new RelayRequestError("api.baseUrl ne doit pas contenir d'identifiants")
  const basePath = base.pathname.replace(/\/+$/, '')

  const url = new URL(base.origin)
  // Le setter encode `?`, `#` et les caractères hors chemin ; les segments `.`/`..` sont résolus ici, puis vérifiés.
  url.pathname = basePath + (builtPath.startsWith('/') ? builtPath : `/${builtPath}`)
  if (url.origin !== base.origin || !(url.pathname === basePath || url.pathname.startsWith(`${basePath}/`))) {
    throw new RelayRequestError("L'URL construite sort de api.baseUrl")
  }

  // --- requête ---------------------------------------------------------------------------------
  const query = input.query ?? {}
  for (const param of params) {
    if (param.in !== 'query' || !Object.hasOwn(query, param.name)) continue
    const value = query[param.name]
    for (const v of Array.isArray(value) ? value : [value]) {
      if (typeof v === 'string') url.searchParams.append(param.name, v)
    }
  }

  // --- en-têtes : seulement ceux construits ici ------------------------------------------------
  const headers = new Headers({ accept: 'application/json' })
  let body: string | undefined
  if (input.body !== undefined && BODY_METHODS.has(entry.method) && entry.op.requestBody) {
    body = JSON.stringify(input.body)
    headers.set('content-type', 'application/json')
  }

  applyAuth(project, input.credential, url, headers)
  return body === undefined ? { url, method: entry.method, headers } : { url, method: entry.method, headers, body }
}

function applyAuth(project: Project, credential: string | undefined, url: URL, headers: Headers): void {
  const auth = project.config.auth
  if (credential === undefined || credential === '' || auth.type === 'none') return
  try {
    switch (auth.type) {
      case 'bearer':
        headers.set('authorization', `Bearer ${credential}`)
        break
      case 'basic':
        headers.set('authorization', `Basic ${Buffer.from(credential, 'utf8').toString('base64')}`)
        break
      case 'apiKey':
        if (auth.in === 'query') {
          url.searchParams.set(auth.name, credential)
        } else {
          if (RESERVED_HEADERS.has(auth.name.toLowerCase())) {
            throw new RelayRequestError(`En-tête réservé, inutilisable pour une clé d'API : ${auth.name}`)
          }
          headers.set(auth.name, credential)
        }
        break
    }
  } catch (err) {
    if (err instanceof RelayRequestError) throw err
    // Headers.set refuse les caractères de contrôle ; le message d'origine pourrait citer l'identifiant.
    throw new RelayRequestError("Identifiant ou nom d'en-tête invalide (caractères interdits)")
  }
}

/** Paramètres de l'opération, fusionnés avec ceux du chemin (l'opération l'emporte à nom et emplacement égaux). */
function collectParameters(
  pathItem: OpenAPIV3.PathItemObject | undefined,
  op: OpenAPIV3.OperationObject,
): OpenAPIV3.ParameterObject[] {
  const merged = new Map<string, OpenAPIV3.ParameterObject>()
  for (const p of [...(pathItem?.parameters ?? []), ...(op.parameters ?? [])]) {
    // La spec importée est déréférencée ; un `$ref` restant (circulaire) est ignoré.
    if ('$ref' in p) continue
    merged.set(`${p.in}:${p.name}`, p)
  }
  return [...merged.values()]
}
