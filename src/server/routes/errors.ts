import os from 'node:os'
import path from 'node:path'
import type { Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import { ProjectError, ReadOnlyError } from '../projects/store.js'
import { RelayRequestError } from '../relay/build-request.js'
import { SpecImportError } from '../spec/import-spec.js'

export const MB = 1024 * 1024

export type Redact = (message: string) => string

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Retire les chemins absolus d'un message destiné au client : dossier des projets, dossier courant, dossier
 * personnel (séparateurs `\` et `/`), puis tout chemin Windows restant.
 */
export function makeRedactor(projectsDir: string): Redact {
  const roots = [path.resolve(projectsDir), process.cwd(), os.homedir()]
    .filter((r) => r.length > 3)
    .flatMap((r) => [r, r.replaceAll('\\', '/')])
    .sort((a, b) => b.length - a.length)
  const patterns = [...new Set(roots)].map((r) => new RegExp(escapeRegExp(r), 'gi'))
  return (message) => {
    let out = message
    for (const p of patterns) out = out.replace(p, '…')
    return out.replace(/\b[A-Za-z]:[\\/][^\s'"]*/g, '…')
  }
}

export function jsonError(c: Context, status: ContentfulStatusCode, error: string, details?: string[]) {
  return c.json(details ? { error, details } : { error }, status)
}

function formatSize(bytes: number): string {
  return bytes >= MB ? `${Math.round(bytes / MB)} Mo` : `${Math.round(bytes / 1024)} Ko`
}

/** Limite de taille du corps, réponse 413 en JSON. */
export function limitBody(maxBytes: number) {
  return bodyLimit({
    maxSize: maxBytes,
    onError: (c) => jsonError(c, 413, `Corps de requête trop volumineux (${formatSize(maxBytes)} maximum).`),
  })
}

/** Corps JSON, ou `undefined` s'il est illisible. */
export async function readJsonBody(c: Context): Promise<{ ok: true; value: unknown } | { ok: false }> {
  try {
    return { ok: true, value: await c.req.json() }
  } catch {
    return { ok: false }
  }
}

const BAD_REQUEST_PREFIXES = [
  'Identifiant de projet invalide',
  'Nom de projet invalide',
  'Version invalide',
  'Configuration invalide',
]

/**
 * Traduit une erreur métier connue en réponse JSON (message français, sans chemin absolu) ; toute autre erreur est
 * relancée vers le gestionnaire global (500 générique).
 */
export function errorResponse(c: Context, err: unknown, redact: Redact) {
  if (err instanceof ReadOnlyError) return jsonError(c, 403, err.message)
  if (err instanceof SpecImportError) return jsonError(c, 400, redact(err.message))
  if (err instanceof RelayRequestError) return jsonError(c, 400, redact(err.message))
  if (err instanceof ProjectError) {
    const message = err.message
    if (message.startsWith('Lecture impossible')) return jsonError(c, 500, 'Lecture impossible d’un fichier du projet.')
    if (message.startsWith('Fichier manquant') || message === 'Projet introuvable.') {
      return jsonError(c, 404, message.includes('/history/') ? 'Version introuvable.' : 'Projet introuvable.')
    }
    if (BAD_REQUEST_PREFIXES.some((p) => message.startsWith(p))) return jsonError(c, 400, redact(message))
    return jsonError(c, 422, redact(message))
  }
  throw err
}
