import { createHash, timingSafeEqual } from 'node:crypto'
import type { Context, MiddlewareHandler } from 'hono'
import { getCookie, setCookie } from 'hono/cookie'

export const TOKEN_COOKIE = 'apivolt_token'

/** Route laissée ouverte sans jeton (aucune donnée) ; le contrôle `Host` s'y applique quand même. */
const OPEN_PATHS = new Set(['/api/health'])
const LOCAL_HOSTNAMES = new Set(['127.0.0.1', 'localhost'])

export type LocalGuardOptions = {
  /** Port d'écoute : le `Host` doit le citer exactement (hors Docker). */
  port: number
  /** Sous Docker, le port publié côté hôte peut différer : `localhost` / `127.0.0.1` acceptés sur tout port. */
  inDocker: boolean
}

/** Comparaison en temps constant : les deux valeurs sont hachées pour avoir la même longueur. */
function sameToken(candidate: string, expected: string): boolean {
  const a = createHash('sha256').update(candidate, 'utf8').digest()
  const b = createHash('sha256').update(expected, 'utf8').digest()
  return timingSafeEqual(a, b) && candidate.length === expected.length
}

function hostAllowed(host: string, opts: LocalGuardOptions): boolean {
  const match = /^([a-z0-9.]+)(?::(\d{1,5}))?$/.exec(host)
  if (!match) return false
  const [, hostname, port] = match
  if (!hostname || !LOCAL_HOSTNAMES.has(hostname)) return false
  if (opts.inDocker) return true
  return port === String(opts.port)
}

const deny = (c: Context, status: 401 | 403 | 421, error: string) => c.json({ error }, status)

/**
 * Garde du mode local, contre une page web malveillante ouverte dans le navigateur de l'utilisateur :
 * - `Host` limité à `127.0.0.1:<port>` / `localhost:<port>` (DNS rebinding) → 421 ;
 * - `Sec-Fetch-Site: cross-site` refusé, et `Origin`, si présente, égale à `http://<Host>` (CSRF) → 403 ;
 * - jeton exigé partout sauf `/api/health` : cookie `apivolt_token`, ou `?token=` sur un GET, qui pose le cookie
 *   (`HttpOnly`, `SameSite=Strict`) puis redirige vers la même URL sans le paramètre → 401 sinon.
 */
export function localGuard(token: string, opts: LocalGuardOptions): MiddlewareHandler {
  if (!token) throw new Error('localGuard : jeton vide')
  return async (c, next) => {
    const host = (c.req.header('host') ?? new URL(c.req.url).host).toLowerCase()
    if (!hostAllowed(host, opts)) return deny(c, 421, 'Hôte refusé : ouvrez Apivolt via 127.0.0.1 ou localhost.')

    if (c.req.header('sec-fetch-site')?.toLowerCase() === 'cross-site') {
      return deny(c, 403, 'Requête refusée : elle provient d’un autre site.')
    }
    const origin = c.req.header('origin')
    if (origin !== undefined && origin.toLowerCase() !== `http://${host}`) {
      return deny(c, 403, 'Requête refusée : origine non autorisée.')
    }

    // Les réponses de la garde ne doivent jamais faire fuiter l'URL (et donc le jeton) vers un tiers.
    c.header('Referrer-Policy', 'no-referrer')

    const url = new URL(c.req.url)
    if (OPEN_PATHS.has(url.pathname)) return next()

    const isRead = c.req.method === 'GET' || c.req.method === 'HEAD'
    const queryToken = url.searchParams.get('token')
    if (isRead && queryToken !== null) {
      if (!sameToken(queryToken, token)) return deny(c, 401, 'Jeton invalide. Relancez Apivolt et utilisez le lien affiché.')
      setCookie(c, TOKEN_COOKIE, token, { httpOnly: true, sameSite: 'Strict', path: '/' })
      url.searchParams.delete('token')
      // Redirection relative : le jeton quitte la barre d'adresse et l'historique.
      // `//evil.com/` serait une URL relative au protocole : un seul `/` en tête, toujours vers ce site.
      const location = '/' + url.pathname.replace(/^\/+/, '') +(url.searchParams.size > 0 ? `?${url.searchParams.toString()}` : '')
      c.header('Cache-Control', 'no-store')
      return c.redirect(location, 302)
    }

    const cookie = getCookie(c, TOKEN_COOKIE)
    if (cookie === undefined || !sameToken(cookie, token)) {
      return deny(c, 401, 'Accès refusé : ouvrez Apivolt avec le lien affiché au lancement.')
    }
    return next()
  }
}
