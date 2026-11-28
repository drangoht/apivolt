import dns from 'node:dns/promises'
import type { LookupOptions } from 'node:dns'
import { isIP, type LookupFunction } from 'node:net'
import ipaddr from 'ipaddr.js'
import { Agent, buildConnector } from 'undici'

const NAT64_WELL_KNOWN = ipaddr.parseCIDR('64:ff9b::/96')
const IPV4_COMPATIBLE = ipaddr.parseCIDR('::/96')

/**
 * Vrai si l'adresse ne doit jamais être contactée en mode « réseau privé bloqué » : tout ce qu'ipaddr.js ne range
 * pas en `unicast` (bouclage, RFC 1918, lien-local, CGNAT, ULA, multicast, non spécifié, diffusion, réservé, banc
 * d'essai, documentation, 6to4, Teredo…), plus les IPv4 enveloppées (mappée `::ffff:a.b.c.d`, NAT64 `64:ff9b::/96`)
 * vérifiées sur l'IPv4 contenue. Une chaîne qui n'est pas une adresse IP est interdite.
 */
export function isForbiddenAddress(ip: string): boolean {
  if (!ipaddr.isValid(ip)) return true
  let addr: ipaddr.IPv4 | ipaddr.IPv6
  try {
    addr = ipaddr.parse(ip)
  } catch {
    return true
  }
  if (addr.kind() === 'ipv6') {
    const v6 = addr as ipaddr.IPv6
    if (v6.isIPv4MappedAddress()) return isForbiddenV4(v6.toIPv4Address())
    if (v6.match(NAT64_WELL_KNOWN)) {
      const b = v6.toByteArray()
      return isForbiddenV4(new ipaddr.IPv4(b.slice(12, 16)))
    }
    // `::a.b.c.d` (IPv4 compatible, déprécié) : jamais légitime, interdit d'office (couvre aussi `::` et `::1`).
    if (v6.match(IPV4_COMPATIBLE)) return true
    return v6.range() !== 'unicast'
  }
  return isForbiddenV4(addr as ipaddr.IPv4)
}

function isForbiddenV4(v4: ipaddr.IPv4): boolean {
  return v4.range() !== 'unicast'
}

// --- connexion gardée -------------------------------------------------------------------------

export type GuardLookupAddress = { address: string; family: number }
/** Résolution DNS injectable (tests) ; par défaut `dns.lookup(hostname, { all: true })`. */
export type GuardLookup = (hostname: string) => Promise<GuardLookupAddress[]>

export type GuardedDispatcherOptions = {
  blockPrivate: boolean
  lookup?: GuardLookup
  /** Délai d'établissement de la connexion (ms), 10 s par défaut. */
  connectTimeoutMs?: number
}

const FORBIDDEN_HOST_CODE = 'APIVOLT_FORBIDDEN_HOST'

/** Connexion refusée par la garde réseau (adresse privée, bouclage…). */
export class ForbiddenHostError extends Error {
  readonly code = FORBIDDEN_HOST_CODE
  constructor(host: string) {
    super(`Hôte refusé (adresse privée ou réservée) : ${host}`)
    this.name = 'ForbiddenHostError'
  }
}

/** Cherche une `ForbiddenHostError` dans l'erreur ou sa chaîne de `cause` (undici enveloppe les erreurs). */
export function isForbiddenHostError(err: unknown): boolean {
  for (let e: unknown = err, depth = 0; e && depth < 10; depth++) {
    if (e instanceof ForbiddenHostError || (e as { code?: unknown }).code === FORBIDDEN_HOST_CODE) return true
    e = (e as { cause?: unknown }).cause
  }
  return false
}

const defaultLookup: GuardLookup = (hostname) => dns.lookup(hostname, { all: true, verbatim: true })

type NodeLookupCallback = (
  err: NodeJS.ErrnoException | null,
  address: string | GuardLookupAddress[],
  family?: number,
) => void

/**
 * Agent undici dont chaque connexion passe par la garde : une IP littérale est vérifiée avant `connect` ; un nom
 * est résolu par le `lookup` du socket, toutes les adresses obtenues sont vérifiées, et le socket se connecte à ces
 * mêmes adresses (aucune seconde résolution, donc pas de DNS rebinding entre vérification et connexion).
 */
export function createGuardedDispatcher(opts: GuardedDispatcherOptions): Agent {
  const resolve = opts.lookup ?? defaultLookup

  const guardedLookup = (hostname: string, options: LookupOptions, callback: NodeLookupCallback): void => {
    resolve(hostname).then(
      (all) => {
        const wanted = options.family === 4 || options.family === 6 ? options.family : 0
        const list = wanted ? all.filter((a) => a.family === wanted) : all
        if (opts.blockPrivate && list.some((a) => isForbiddenAddress(a.address))) {
          callback(new ForbiddenHostError(hostname), '')
          return
        }
        const first = list[0]
        if (!first) {
          callback(Object.assign(new Error(`Aucune adresse pour ${hostname}`), { code: 'ENOTFOUND' }), '')
          return
        }
        if (options.all) callback(null, list)
        else callback(null, first.address, first.family)
      },
      (err: unknown) => callback(err as NodeJS.ErrnoException, ''),
    )
  }

  const base = buildConnector({
    lookup: guardedLookup as unknown as LookupFunction,
    timeout: opts.connectTimeoutMs ?? 10_000,
  })
  const connect: buildConnector.connector = (options, callback) => {
    const host = options.hostname.replace(/^\[(.*)\]$/, '$1')
    // net.connect ne consulte pas `lookup` pour une IP littérale : vérification explicite.
    if (opts.blockPrivate && isIP(host) !== 0 && isForbiddenAddress(host)) {
      callback(new ForbiddenHostError(host), null)
      return
    }
    base(options, callback)
  }
  return new Agent({ connect })
}
