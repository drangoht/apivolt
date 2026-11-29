import type { Context, MiddlewareHandler } from 'hono'
import { getConnInfo } from '@hono/node-server/conninfo'
import ipaddr from 'ipaddr.js'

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

export type RateLimiter = MiddlewareHandler & { size: () => number; sweeps: () => number }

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

  let sweeps = 0
  function sweep(t: number): void {
    for (const [key, entry] of entries) if (entry.resetAt <= t) entries.delete(key)
    lastSweep = t
    sweeps++
  }

  const middleware: MiddlewareHandler = async (c, next) => {
    const t = now()
    // Purge complète au plus une fois par fenêtre (jamais O(n) à chaque requête, même table pleine).
    if (t - lastSweep >= opts.windowMs) sweep(t)
    const key = opts.keyOf(c)
    let entry = entries.get(key)
    if (entry && entry.resetAt <= t) {
      entries.delete(key)
      entry = undefined
    }
    if (!entry) {
      // Table pleine : la clé la plus ancienne sort (ordre d'insertion de la Map = ancienneté).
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
  return Object.assign(middleware, { size: () => entries.size, sweeps: () => sweeps })
}

/**
 * Plafond global d'appels simultanés : au-delà de `max` en cours, réponse 503 `{ error }` immédiate avec
 * `Retry-After` (aucune file d'attente). La place est rendue à la fin de la requête, même en cas d'erreur.
 */
export function concurrencyLimit(opts: { max: number; retryAfterSec: number }): MiddlewareHandler {
  let inFlight = 0
  return async (c, next) => {
    if (inFlight >= opts.max) {
      c.header('Retry-After', String(opts.retryAfterSec))
      return c.json({ error: 'Démo très sollicitée : réessayez dans quelques secondes.' }, 503)
    }
    inFlight++
    try {
      await next()
    } finally {
      inFlight--
    }
  }
}

const MAX_IP_LENGTH = 64

/**
 * Clé de comptage d'une adresse : une IPv6 compte pour son préfixe /64 (un abonné reçoit souvent un /64 entier, qui
 * donnerait sinon une infinité de compteurs), une IPv4 mappée (`::ffff:a.b.c.d`) comme l'IPv4. Autre texte : tel quel.
 */
export function ipKey(address: string): string {
  if (!ipaddr.isValid(address)) return address
  const ip = ipaddr.process(address)
  if (ip.kind() === 'ipv4') return ip.toString()
  const parts = (ip as ipaddr.IPv6).parts.slice(0, 4)
  return `${parts.map((p) => p.toString(16)).join(':')}::/64`
}

/**
 * IP du client (clé de `ipKey`) : `X-Real-IP` (posé par nginx) seulement si le serveur est derrière le proxy
 * (`APIVOLT_TRUST_PROXY=1`), sinon l'adresse de la socket. Sans socket (tests via `app.request`), une clé commune.
 */
export function clientIp(c: Context, trustProxy: boolean): string {
  if (trustProxy) {
    const real = c.req.header('x-real-ip')?.trim()
    if (real && real.length <= MAX_IP_LENGTH) return ipKey(real)
  }
  try {
    const address = getConnInfo(c).remote.address
    return address ? ipKey(address) : 'inconnue'
  } catch {
    return 'inconnue'
  }
}
