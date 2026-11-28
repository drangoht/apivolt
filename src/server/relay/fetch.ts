import { fetch, type Dispatcher } from 'undici'
import { createGuardedDispatcher, isForbiddenHostError, type GuardLookup } from '../security/ip-guard.js'
import type { RelayError, RelayResult } from '../../shared/relay.js'
import type { RelayRequest } from './build-request.js'

export const RELAY_TIMEOUT_MS = 15_000
export const RELAY_MAX_BYTES = 5 * 1024 * 1024
const MAX_CONNECT_TIMEOUT_MS = 10_000

export type FetchGuardedOptions = {
  blockPrivate: boolean
  timeoutMs: number
  maxBytes: number
  /** Méthode, en-têtes et corps : seulement ceux construits par le serveur. GET sans corps par défaut. */
  init?: { method?: string; headers?: Headers; body?: string }
  /** Résolution DNS injectable (tests). */
  lookup?: GuardLookup
  /** Agent fourni par l'appelant (il doit alors être gardé) ; sinon un agent gardé est créé puis détruit. */
  dispatcher?: Dispatcher
}

export type FetchGuardedResponse = { status: number; contentType: string; text: string; location?: string }
export type FetchGuardedResult = FetchGuardedResponse | RelayError

const forbidden = (message: string): RelayError => ({ error: 'FORBIDDEN_HOST', message })

/**
 * Téléchargement de bas niveau sous garde : http(s) seulement, connexion via l'agent gardé, redirections jamais
 * suivies, délai global (connexion + en-têtes + corps), plafond d'octets appliqué pendant la lecture. Aucun cookie
 * n'est envoyé (pas de magasin de cookies) et aucun en-tête de réponse n'est renvoyé hors `content-type` et
 * `location` (redirection, en donnée).
 */
export async function fetchGuarded(url: URL, opts: FetchGuardedOptions): Promise<FetchGuardedResult> {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return forbidden(`Protocole refusé : ${url.protocol}`)
  if (url.username || url.password) return forbidden("URL avec identifiants refusée")

  const ownDispatcher = opts.dispatcher
    ? undefined
    : createGuardedDispatcher({
        blockPrivate: opts.blockPrivate,
        lookup: opts.lookup,
        connectTimeoutMs: Math.min(opts.timeoutMs, MAX_CONNECT_TIMEOUT_MS),
      })
  const dispatcher = opts.dispatcher ?? ownDispatcher
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, opts.timeoutMs)

  try {
    const headers: Record<string, string> = {}
    opts.init?.headers?.forEach((value, name) => (headers[name] = value))
    const res = await fetch(url, {
      method: opts.init?.method ?? 'GET',
      headers,
      body: opts.init?.body,
      redirect: 'manual',
      credentials: 'omit',
      dispatcher,
      signal: controller.signal,
    })
    const contentType = res.headers.get('content-type') ?? ''
    const location = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null

    const tooLarge: RelayError = {
      error: 'TOO_LARGE',
      message: `Réponse trop volumineuse (plus de ${opts.maxBytes} octets)`,
    }
    const declared = Number(res.headers.get('content-length') ?? '')
    if (Number.isFinite(declared) && declared > opts.maxBytes) {
      controller.abort()
      return tooLarge
    }

    const chunks: Uint8Array[] = []
    let total = 0
    if (res.body) {
      const reader = res.body.getReader()
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        total += value.byteLength
        if (total > opts.maxBytes) {
          controller.abort()
          await reader.cancel().catch(() => {})
          return tooLarge
        }
        chunks.push(value)
      }
    }
    const text = new TextDecoder().decode(Buffer.concat(chunks))
    return location === null
      ? { status: res.status, contentType, text }
      : { status: res.status, contentType, text, location }
  } catch (err) {
    if (timedOut) return { error: 'TIMEOUT', message: `Délai dépassé (${opts.timeoutMs} ms)` }
    if (isForbiddenHostError(err)) return forbidden(`Hôte refusé (adresse privée ou réservée) : ${url.hostname}`)
    return { error: 'NETWORK', message: `Erreur réseau${networkCode(err)}` }
  } finally {
    clearTimeout(timer)
    if (ownDispatcher) await ownDispatcher.destroy().catch(() => {})
  }
}

/** Code d'erreur système seulement (ECONNREFUSED…) : jamais le message brut, qui pourrait citer la requête. */
function networkCode(err: unknown): string {
  for (let e: unknown = err, depth = 0; e && depth < 10; depth++) {
    const code = (e as { code?: unknown }).code
    if (typeof code === 'string' && /^[A-Z0-9_]+$/.test(code)) return ` (${code})`
    e = (e as { cause?: unknown }).cause
  }
  return ''
}

export type RelayFetchOptions = {
  blockPrivate: boolean
  /** Mode démo : noms d'hôte autorisés, comparés exactement (sans casse) avant toute connexion. */
  allowHosts?: string[]
  timeoutMs?: number
  maxBytes?: number
  lookup?: GuardLookup
}

/** Exécute une requête construite par `buildRelayRequest` et met la réponse au format `RelayResult`. */
export async function relayFetch(req: RelayRequest, opts: RelayFetchOptions): Promise<RelayResult> {
  if (opts.allowHosts) {
    const allowed = new Set(opts.allowHosts.map((h) => h.toLowerCase()))
    if (!allowed.has(req.url.hostname.toLowerCase())) {
      return forbidden(`Hôte hors de la liste autorisée : ${req.url.hostname}`)
    }
  }
  const result = await fetchGuarded(req.url, {
    blockPrivate: opts.blockPrivate,
    timeoutMs: opts.timeoutMs ?? RELAY_TIMEOUT_MS,
    maxBytes: opts.maxBytes ?? RELAY_MAX_BYTES,
    lookup: opts.lookup,
    init: { method: req.method, headers: req.headers, body: req.body },
  })
  if ('error' in result) return result
  const body = isJson(result.contentType) ? parseJsonOrText(result.text) : result.text
  return result.location === undefined
    ? { status: result.status, contentType: result.contentType, body, truncated: false }
    : { status: result.status, contentType: result.contentType, body, truncated: false, location: result.location }
}

function isJson(contentType: string): boolean {
  const mime = contentType.split(';')[0]?.trim().toLowerCase() ?? ''
  return mime === 'application/json' || mime.endsWith('+json')
}

function parseJsonOrText(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}
