// Détection de la pagination d'une liste par les noms usuels des paramètres de requête et des propriétés de la réponse.

import type { OpenAPIV3 } from 'openapi-types'
import type { ListPage } from '../../shared/config-schema.js'
import { childPath, isRecord, isScalar, properties, schemaType, type Schema } from './schema.js'

type Pagination = NonNullable<ListPage['pagination']>

const PER_PAGE_NAMES = ['per_page', 'perpage', 'page_size', 'pagesize', 'limit', 'size']
const NEXT_CURSOR_NAMES = ['next_cursor', 'nextcursor', 'next_token', 'nexttoken', 'next_page_token', 'nextpagetoken']
const TOTAL_NAMES = ['total', 'total_count', 'totalcount', 'total_results', 'totalresults', 'count']

function queryParams(op: OpenAPIV3.OperationObject): Map<string, string> {
  const names = new Map<string, string>()
  for (const p of op.parameters ?? []) {
    if (isRecord(p) && p.in === 'query' && typeof p.name === 'string') names.set(p.name.toLowerCase(), p.name)
  }
  return names
}

/**
 * Premier chemin `$.nom` ou `$.parent.nom` (une seule imbrication) vers une propriété dont le nom figure dans
 * `names` (ordre de priorité) et que `accept` retient. Les propriétés de premier niveau passent d'abord.
 */
function findProperty(
  schema: Schema | undefined,
  names: string[],
  accept: (s: Schema) => boolean,
): string | undefined {
  const levels: [string, Schema | undefined][] = [['$', schema]]
  for (const [key, child] of properties(schema)) {
    const path = childPath('$', key)
    if (path && schemaType(child) === 'object') levels.push([path, child])
  }
  for (const [path, level] of levels) {
    const props = properties(level)
    for (const name of names) {
      const hit = props.find(([key, child]) => key.toLowerCase() === name && child && accept(child))
      if (hit) return childPath(path, hit[0])
    }
  }
  return undefined
}

function isUri(schema: Schema): boolean {
  const format = schema.format?.toLowerCase()
  const example = typeof schema.example === 'string' ? schema.example : ''
  return schemaType(schema) === 'string' && (format === 'uri' || format === 'url' || /^https?:\/\//i.test(example))
}

/**
 * Pagination d'une opération de liste : `limit`+`offset` → offset, `page` (+ `per_page`/`limit`) → page,
 * `cursor` (avec un curseur suivant dans la réponse) → cursor, propriété `next` de type URI → nextUrl.
 */
export function detectPagination(
  op: OpenAPIV3.OperationObject,
  responseSchema: Schema | undefined,
): Pagination | undefined {
  const params = queryParams(op)
  const limit = params.get('limit')
  const offset = params.get('offset')
  if (limit && offset) return { style: 'offset', limit, offset }

  const page = params.get('page')
  if (page) {
    const perPage = PER_PAGE_NAMES.map((n) => params.get(n)).find((n) => n !== undefined)
    return perPage ? { style: 'page', page, perPage } : { style: 'page', page }
  }

  const cursor = params.get('cursor')
  if (cursor) {
    const nextCursor = findProperty(responseSchema, NEXT_CURSOR_NAMES, isScalar)
    if (nextCursor) return { style: 'cursor', cursor, nextCursor }
  }

  const next = findProperty(responseSchema, ['next'], isUri)
  return next ? { style: 'nextUrl', next } : undefined
}

/** Chemin du nombre total d'éléments (`total`, `total_count`, `count`…), au premier niveau ou sous une enveloppe. */
export function detectTotal(responseSchema: Schema | undefined): string | undefined {
  return findProperty(responseSchema, TOTAL_NAMES, (s) => {
    const t = schemaType(s)
    return t === 'integer' || t === 'number'
  })
}
