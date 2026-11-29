import type { OpenApiDoc } from '../../shared/operations.js'

// Repris de la v1 (v1-reprise/lib/openapi-minifier.ts), typé et généralisé : les schémas sont nettoyés partout
// (réponses, paramètres, corps, composants), pas seulement dans `components.schemas`.

const METHODS = new Set(['get', 'post', 'put', 'patch', 'delete'])
/** Texte libre ou exemples : inutiles pour construire une config, et vecteur principal d'injection de consignes. */
const NOISE_KEYS = new Set(['description', 'summary', 'example', 'examples', 'externalDocs', 'operationId', 'tags', 'default', 'title'])

type Json = null | boolean | number | string | Json[] | { [key: string]: Json }

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Copie nettoyée : retire descriptions, exemples, extensions `x-*` et opérations hors GET/POST/PUT/PATCH/DELETE
 * (le `summary` d'une opération est remis par `minifySpec`, tronqué).
 * `insideProperties` : sous `properties`, les clés sont des noms de champs (un champ peut s'appeler `description`).
 */
function clean(value: unknown, insideProperties = false): Json {
  if (Array.isArray(value)) return value.map((v) => clean(v))
  if (!isObject(value)) return value as Json
  const out: { [key: string]: Json } = {}
  for (const [key, child] of Object.entries(value)) {
    if (!insideProperties && (NOISE_KEYS.has(key) || key.startsWith('x-'))) continue
    out[key] = clean(child, !insideProperties && key === 'properties')
  }
  return out
}

export const MAX_SUMMARY_CHARS = 120

function shortSummary(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > MAX_SUMMARY_CHARS ? `${flat.slice(0, MAX_SUMMARY_CHARS - 1)}…` : flat
}

/** Spec réduite pour le prompt du LLM ; l'entrée n'est pas modifiée. */
export function minifySpec(spec: OpenApiDoc): Json {
  const out: { [key: string]: Json } = {}
  if (spec.openapi) out.openapi = spec.openapi
  if (spec.servers) out.servers = clean(spec.servers)
  const paths: { [key: string]: Json } = {}
  for (const [pathKey, item] of Object.entries(spec.paths ?? {})) {
    if (!isObject(item)) continue
    const ops: { [key: string]: Json } = {}
    for (const [key, child] of Object.entries(item)) {
      if (key === 'parameters') ops[key] = clean(child)
      else if (METHODS.has(key)) {
        const cleaned = clean(child)
        // Le résumé de l'opération (court) est le meilleur indice pour des libellés parlants : gardé, tronqué.
        const summary = isObject(child) && typeof child.summary === 'string' ? shortSummary(child.summary) : ''
        ops[key] = summary && isObject(cleaned) ? { summary, ...cleaned } : cleaned
      }
    }
    paths[pathKey] = ops
  }
  out.paths = paths
  if (spec.components) {
    const components: { [key: string]: Json } = {}
    for (const key of ['schemas', 'parameters', 'responses', 'requestBodies'] as const) {
      const section = spec.components[key]
      if (!section) continue
      // Noms de composants conservés tels quels (un schéma peut s'appeler `Description`).
      const cleaned: { [key: string]: Json } = {}
      for (const [name, child] of Object.entries(section)) cleaned[name] = clean(child)
      components[key] = cleaned
    }
    out.components = components
  }
  return out
}
