import { fetchGuarded, type FetchGuardedResult } from '../relay/fetch.js'
import type { GuardLookup } from '../security/ip-guard.js'

export const SPEC_URL_TIMEOUT_MS = 15_000
export const SPEC_URL_MAX_BYTES = 5 * 1024 * 1024
export const SPEC_URL_MAX_REDIRECTS = 5

/** Téléchargement d'une URL (jamais de redirection suivie : elle est renvoyée dans `location`). */
export type FetchSpecText = (url: URL) => Promise<FetchGuardedResult>

/** Échec du téléchargement, avec le statut HTTP à renvoyer au client. */
export class SpecUrlError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 422 | 502 | 504,
  ) {
    super(message)
    this.name = 'SpecUrlError'
  }
}

/** URL http(s) sans identifiants ni fragment. */
export function parseSpecUrl(raw: string): URL {
  let url: URL
  try {
    url = new URL(raw.trim())
  } catch {
    throw new SpecUrlError('URL de spec invalide.', 400)
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new SpecUrlError('URL de spec refusée : seules les adresses http et https sont acceptées.', 400)
  }
  if (url.username || url.password) {
    throw new SpecUrlError('URL de spec refusée : identifiants dans l’URL interdits.', 400)
  }
  url.hash = ''
  return url
}

/**
 * Télécharge le texte d'une spec. Les redirections sont suivies ici, une à une (5 au plus), chaque saut repassant
 * par `parseSpecUrl` et par le téléchargement gardé : une redirection ne peut pas mener vers un protocole ou une
 * adresse que l'URL de départ n'aurait pas pu atteindre. Renvoie aussi l'URL finale, base des `servers` relatifs.
 */
export async function downloadSpec(raw: string, fetchText: FetchSpecText): Promise<{ text: string; url: URL }> {
  let url = parseSpecUrl(raw)
  for (let hop = 0; ; hop++) {
    const result = await fetchText(url)
    if ('error' in result) {
      switch (result.error) {
        case 'FORBIDDEN_HOST':
          throw new SpecUrlError(`Téléchargement refusé : ${result.message}`, 400)
        case 'TOO_LARGE':
          throw new SpecUrlError('Spec trop volumineuse (5 Mo maximum).', 422)
        case 'TIMEOUT':
          throw new SpecUrlError(`Délai dépassé (${SPEC_URL_TIMEOUT_MS / 1000} s) en téléchargeant la spec.`, 504)
        default:
          throw new SpecUrlError(`Téléchargement impossible : ${result.message}.`, 502)
      }
    }
    if (result.location !== undefined) {
      if (hop >= SPEC_URL_MAX_REDIRECTS) throw new SpecUrlError('Trop de redirections.', 502)
      let next: URL
      try {
        next = new URL(result.location, url)
      } catch {
        throw new SpecUrlError('Redirection vers une adresse invalide.', 502)
      }
      url = parseSpecUrl(next.href)
      continue
    }
    if (result.status < 200 || result.status >= 300) {
      throw new SpecUrlError(`Le serveur a répondu ${result.status} pour cette adresse.`, 502)
    }
    return { text: result.text, url }
  }
}

/** `FetchSpecText` de production : téléchargement gardé, 15 s et 5 Mo, sans cookie ni identifiant. */
export function createSpecFetcher(opts: { blockPrivate: boolean; lookup?: GuardLookup }): FetchSpecText {
  return (url) =>
    fetchGuarded(url, {
      blockPrivate: opts.blockPrivate,
      timeoutMs: SPEC_URL_TIMEOUT_MS,
      maxBytes: SPEC_URL_MAX_BYTES,
      ...(opts.lookup ? { lookup: opts.lookup } : {}),
      init: {
        headers: new Headers({
          accept: 'application/json, application/yaml, text/yaml, text/plain;q=0.9, */*;q=0.5',
          'user-agent': 'Apivolt/2 (import de spec)',
        }),
      },
    })
}
