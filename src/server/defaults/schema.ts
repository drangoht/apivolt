// Lecture prudente des schémas JSON d'une spec déréférencée : les références circulaires restent en `$ref`
// (traitées comme opaques), `allOf` est fusionné, `oneOf`/`anyOf` réduits à leur première branche exploitable.
// Quand le schéma ne dit rien de la structure, l'exemple fourni par la spec sert à la déduire.

import type { Field, Format } from '../../shared/config-schema.js'

export type Schema = {
  type?: string | string[]
  format?: string
  properties?: Record<string, unknown>
  items?: unknown
  required?: string[]
  enum?: unknown[]
  example?: unknown
  maxLength?: number
}

type SchemaType = 'object' | 'array' | 'string' | 'number' | 'integer' | 'boolean'

const MAX_EXAMPLE_DEPTH = 6
const resolved = new WeakMap<object, Schema | null>()

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Schéma exploitable, ou `undefined` s'il est absent ou opaque (référence circulaire restée en `$ref`). */
export function resolveSchema(raw: unknown): Schema | undefined {
  if (!isRecord(raw) || '$ref' in raw) return undefined
  const cached = resolved.get(raw)
  if (cached !== undefined) return cached ?? undefined
  resolved.set(raw, null) // garde contre un cycle pendant la résolution
  const result = computeResolved(raw)
  resolved.set(raw, result ?? null)
  return result
}

function computeResolved(raw: Record<string, unknown>): Schema | undefined {
  if (Array.isArray(raw.allOf)) {
    const parts = raw.allOf.map(resolveSchema).filter((p): p is Schema => p !== undefined)
    const properties: Record<string, unknown> = { ...(isRecord(raw.properties) ? raw.properties : {}) }
    const required: string[] = Array.isArray(raw.required) ? [...(raw.required as string[])] : []
    for (const part of parts) {
      Object.assign(properties, part.properties ?? {})
      required.push(...(part.required ?? []))
    }
    if (Object.keys(properties).length > 0) return { type: 'object', properties, required }
    return parts[0]
  }
  const alternatives = raw.oneOf ?? raw.anyOf
  if (Array.isArray(alternatives)) {
    for (const alt of alternatives) {
      const schema = resolveSchema(alt)
      if (schema && schemaType(schema) !== undefined) return schema
    }
    return undefined
  }
  return raw as Schema
}

export function schemaType(schema: Schema | undefined): SchemaType | undefined {
  if (!schema) return undefined
  const declared = Array.isArray(schema.type) ? schema.type.find((t) => t !== 'null') : schema.type
  if (declared) return declared as SchemaType
  if (isRecord(schema.properties)) return 'object'
  if (schema.items !== undefined) return 'array'
  return undefined
}

export function isScalar(schema: Schema | undefined): boolean {
  const t = schemaType(schema)
  return t === 'string' || t === 'number' || t === 'integer' || t === 'boolean'
}

/** Vrai si le schéma décrit une structure : objet avec propriétés ou tableau. */
function hasStructure(schema: Schema | undefined): boolean {
  const t = schemaType(schema)
  return (t === 'object' && isRecord(schema?.properties) && Object.keys(schema.properties).length > 0) || t === 'array'
}

export function properties(schema: Schema | undefined): [string, Schema | undefined][] {
  if (!schema || !isRecord(schema.properties)) return []
  return Object.entries(schema.properties).map(([k, v]) => [k, resolveSchema(v)])
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/

/** Schéma déduit d'une valeur d'exemple (l'exemple est conservé sur les chaînes pour deviner le format). */
export function schemaFromExample(value: unknown, depth = 0): Schema | undefined {
  if (depth > MAX_EXAMPLE_DEPTH || value === null || value === undefined) return undefined
  if (Array.isArray(value)) return { type: 'array', items: schemaFromExample(value[0], depth + 1) }
  if (isRecord(value)) {
    const props: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value)) {
      const child = schemaFromExample(v, depth + 1)
      if (child) props[k] = child
    }
    return { type: 'object', properties: props }
  }
  if (typeof value === 'boolean') return { type: 'boolean' }
  if (typeof value === 'number') return { type: Number.isInteger(value) ? 'integer' : 'number' }
  if (typeof value === 'string') {
    if (/^https?:\/\//i.test(value)) return { type: 'string', format: 'uri', example: value }
    if (ISO_DATE.test(value)) return { type: 'string', format: 'date-time', example: value }
    return { type: 'string', example: value }
  }
  return undefined
}

type Media = { schema?: unknown; example?: unknown; examples?: Record<string, unknown> }

function pickMedia(content: unknown): Media | undefined {
  if (!isRecord(content)) return undefined
  const keys = Object.keys(content)
  const key = keys.find((k) => /json/i.test(k)) ?? keys[0]
  const media = key === undefined ? undefined : content[key]
  return isRecord(media) ? (media as Media) : undefined
}

function firstExample(media: Media): unknown {
  if (media.example !== undefined) return media.example
  const first = isRecord(media.examples) ? Object.values(media.examples)[0] : undefined
  return isRecord(first) ? first.value : undefined
}

/** Schéma d'un contenu (`content` OpenAPI) : schéma déclaré s'il est structuré, sinon déduit de l'exemple. */
export function contentSchema(content: unknown): Schema | undefined {
  const media = pickMedia(content)
  if (!media) return undefined
  const declared = resolveSchema(media.schema)
  if (hasStructure(declared)) return declared
  return schemaFromExample(firstExample(media) ?? declared?.example) ?? declared
}

function successResponse(responses: unknown): Record<string, unknown> | undefined {
  if (!isRecord(responses)) return undefined
  const keys = Object.keys(responses)
  const key = ['200', '201', ...keys.filter((k) => /^2/.test(k)), 'default'].find((k) => isRecord(responses[k]))
  const response = key === undefined ? undefined : responses[key]
  return isRecord(response) ? response : undefined
}

/** Schéma de la réponse de succès d'une opération (200, 201, autre 2xx, puis `default`). */
export function successSchema(responses: unknown): Schema | undefined {
  return contentSchema(successResponse(responses)?.content)
}

/** Vrai si la réponse de succès déclare un contenu JSON avec un schéma ou un exemple (même opaque). */
export function declaresJsonResponse(responses: unknown): boolean {
  const content = successResponse(responses)?.content
  if (!isRecord(content)) return false
  return Object.entries(content).some(
    ([type, media]) =>
      /json/i.test(type) &&
      isRecord(media) &&
      (media.schema !== undefined || media.example !== undefined || media.examples !== undefined),
  )
}

/** Vrai si la réponse est structurée (objet à propriétés ou tableau) ; sinon l'interface ne peut rien en déduire. */
export function isStructured(schema: Schema | undefined): schema is Schema {
  return hasStructure(schema)
}

// --- champs affichés ---------------------------------------------------------------------------

const SAFE_KEY = /^[A-Za-z0-9_-]+$/

/** Ajoute une clé à un JSONPath restreint ; `undefined` si la clé n'est pas exprimable. */
export function childPath(path: string, key: string): string | undefined {
  if (SAFE_KEY.test(key)) return `${path}.${key}`
  if (key.includes('\\')) return undefined
  if (!key.includes("'")) return `${path}['${key}']`
  if (!key.includes('"')) return `${path}["${key}"]`
  return undefined
}

export function humanize(text: string): string {
  const spaced = text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_\-\s/]+/g, ' ')
    .trim()
    .toLowerCase()
  return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}

const IMAGE_WORD = /image|sprite|thumbnail|avatar|photo|picture|logo/i
const IMAGE_FILE = /^https?:\/\/\S+\.(png|jpe?g|gif|webp|svg|avif)(\?\S*)?$/i
const LINK_NAMES = new Set(['url', 'uri', 'src', 'href', 'link'])
const DATE_NAME = /(^|_)(date|datetime)$|_at$|[a-z](At|Date)$/

/**
 * Format d'affichage d'un champ scalaire. `context` = noms des propriétés parentes et segments du chemin de
 * l'opération : un champ `url` sous `images` ou dans `/images/search` désigne une image.
 */
export function formatFor(name: string, schema: Schema, context: string[]): Format {
  const t = schemaType(schema)
  if (t === 'boolean') return 'boolean'
  if (t === 'integer' || t === 'number') return 'number'
  const format = schema.format?.toLowerCase()
  if (format === 'date-time' || format === 'date') return 'date'
  const example = typeof schema.example === 'string' ? schema.example : ''
  const urlLike =
    format === 'uri' || format === 'url' || /ur[il]$/i.test(name) || /^https?:\/\//i.test(example)
  if (urlLike) {
    const imageLike =
      IMAGE_WORD.test(name) ||
      IMAGE_FILE.test(example) ||
      (LINK_NAMES.has(name.toLowerCase()) && context.some((c) => IMAGE_WORD.test(c)))
    return imageLike ? 'image' : 'link'
  }
  if (DATE_NAME.test(name)) return 'date'
  return 'text'
}

/**
 * Champs scalaires d'un objet, dans l'ordre de la spec ; `depth` > 0 descend dans les objets imbriqués
 * (pas dans les tableaux). Le libellé reprend les clés relatives à l'objet de départ.
 */
export function scalarFields(
  schema: Schema | undefined,
  path: string,
  context: string[],
  depth = 0,
  prefix: string[] = [],
): Field[] {
  const fields: Field[] = []
  for (const [key, child] of properties(schema)) {
    const childPathValue = childPath(path, key)
    if (!child || childPathValue === undefined) continue
    if (isScalar(child)) {
      fields.push({ field: childPathValue, label: humanize([...prefix, key].join(' ')), format: formatFor(key, child, context) })
    } else if (depth > 0 && schemaType(child) === 'object') {
      fields.push(...scalarFields(child, childPathValue, [...context, key], depth - 1, [...prefix, key]))
    }
  }
  return fields
}
