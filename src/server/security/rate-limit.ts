import type { Context, MiddlewareHandler } from 'hono'
import { getConnInfo } from '@hono/node-server/conninfo'

export type RateLimitOptions = {
  windowMs: number
  max: number
  /** Clé de comptage (IP du client). */
  keyOf: (c: Context) => string
  /** Plafond de clés suivies (mémoire bornée) ; au-delà, les plus anciennes sont oubliées. 10 000 par défaut. */
  maxKeys?: number
  /** Horloge injectable (tests). */
  now?: () => number
}

export type RateLimiter = MiddlewareHandler & { size: () => number }

type Entry = { count: number; resetAt: number }

const DEFAULT_MAX_KEYS = 10_000

/**
 * Limite de débit à fenêtre fixe par clé : `max` requêtes par `windowMs`, puis 429 `{ error }` avec `Retry-After`
 * (secondes). Mémoire bornée : les entrées expirées sont purgées au plus une fois par fenêtre, et la table ne dépasse
 * jamais `maxKeys` (les clés les plus anciennes sortent d'abord).
 */
export function rateLimit(opts: RateLimitOptions): RateLimiter {
  const maxKeys = opts.maxKeys ?? DEFAULT_MAX_KEYS
  const now = opts.now ?? Date.now
  const entries = new Map<string, Entry>()
  let lastSweep = now()

  function sweep(t: number): void {
    for (const [key, entry] of entries) if (entry.resetAt <= t) entries.delete(key)
    lastSweep = t
  }

  const middleware: MiddlewareHandler = async (c, next) => {
    const t = now()
    if (t - lastSweep >= opts.windowMs) sweep(t)
    const key = opts.keyOf(c)
    let entry = entries.get(key)
    if (entry && entry.resetAt <= t) {
      entries.delete(key)
      entry = undefined
    }
    if (!entry) {
      if (entries.size >= maxKeys) sweep(t)
      // Ordre d'insertion de la Map = ancienneté : la première clé est la plus ancienne.
      while (entries.size >= maxKeys) {
        const oldest = entries.keys().next().value
        if (oldest === undefined) break
        entries.delete(oldest)
      }
      entry = { count: 0, resetAt: t + opts.windowMs }
      entries.set(key, entry)
    }
    entry.count++
    if (entry.count > opts.max) {
      c.header('Retry-After', String(Math.max(1, Math.ceil((entry.resetAt - t) / 1000))))
      return c.json({ error: 'Trop de requêtes : réessayez dans un instant.' }, 429)
    }
    await next()
  }
  return Object.assign(middleware, { size: () => entries.size })
}

const MAX_IP_LENGTH = 64

/**
 * IP du client : `X-Real-IP` (posé par nginx) seulement si le serveur est derrière le proxy (`APIVOLT_TRUST_PROXY=1`),
 * sinon l'adresse de la socket. Sans socket (tests via `app.request`), une clé commune.
 */
export function clientIp(c: Context, trustProxy: boolean): string {
  if (trustProxy) {
    const real = c.req.header('x-real-ip')?.trim()
    if (real && real.length <= MAX_IP_LENGTH) return real
  }
  try {
    return getConnInfo(c).remote.address ?? 'inconnue'
  } catch {
    return 'inconnue'
  }
}
