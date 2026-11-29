import type { ListPage } from '../../shared/config-schema.js'
import { evaluatePath } from '../../shared/json-path.js'
import { nextUrlToQuery } from './next-url.js'
import { paramValue } from './params.js'

export type PaginationConfig = NonNullable<ListPage['pagination']>

export const PAGE_SIZE = 20

/** Paramètres de la route cliente qui portent l'état de pagination (hors paramètres de chemin de l'opération). */
const CURSOR_KEY = 'cursor'
const NEXT_KEY = 'next'
const OFFSET_KEY = 'offset'
const PAGE_KEY = 'page'

function positiveInt(value: string | null, fallback: number, min: number): number {
  const n = value === null ? Number.NaN : Number.parseInt(value, 10)
  return Number.isFinite(n) && n >= min ? n : fallback
}

/** Paramètres de requête à envoyer au relais pour la page courante. */
export function paginationQuery(pagination: PaginationConfig | undefined, search: URLSearchParams): Record<string, string> | undefined {
  if (!pagination) return undefined
  switch (pagination.style) {
    case 'offset':
      return { [pagination.limit]: String(PAGE_SIZE), [pagination.offset]: String(positiveInt(search.get(OFFSET_KEY), 0, 0)) }
    case 'page':
      return {
        [pagination.page]: String(positiveInt(search.get(PAGE_KEY), 1, 1)),
        ...(pagination.perPage ? { [pagination.perPage]: String(PAGE_SIZE) } : {}),
      }
    case 'cursor': {
      const cursor = search.get(CURSOR_KEY)
      return cursor ? { [pagination.cursor]: cursor } : undefined
    }
    case 'nextUrl': {
      const next = search.get(NEXT_KEY)
      return next ? Object.fromEntries(new URLSearchParams(next)) : undefined
    }
  }
}

export type PaginationContext = {
  pagination: PaginationConfig
  search: URLSearchParams
  body: unknown
  rowCount: number
  total: number | undefined
  baseUrl: string
  operationPath: string
}

export type PaginationLinks = {
  /** Nouveaux paramètres d'URL de la route pour aller à la page suivante / précédente ; absent = bouton désactivé. */
  next?: URLSearchParams
  previous?: URLSearchParams
  /** `false` : le style ne permet pas de revenir en arrière par URL (le curseur passe par une pile en mémoire). */
  hasPrevious: boolean
  /** Curseur courant (cursor) à empiler quand on avance. */
  currentCursor?: string
  summary?: string
}

function withParam(search: URLSearchParams, key: string, value: string | null): URLSearchParams {
  const copy = new URLSearchParams(search)
  if (value === null) copy.delete(key)
  else copy.set(key, value)
  return copy
}

/** Calcule les liens Précédent / Suivant de la page courante. */
export function paginationLinks(ctx: PaginationContext): PaginationLinks {
  const { pagination, search, body, rowCount, total } = ctx
  switch (pagination.style) {
    case 'offset': {
      const offset = positiveInt(search.get(OFFSET_KEY), 0, 0)
      const hasMore = total !== undefined ? offset + PAGE_SIZE < total : rowCount >= PAGE_SIZE
      return {
        hasPrevious: true,
        ...(offset > 0 ? { previous: withParam(search, OFFSET_KEY, String(Math.max(0, offset - PAGE_SIZE))) } : {}),
        ...(hasMore ? { next: withParam(search, OFFSET_KEY, String(offset + PAGE_SIZE)) } : {}),
        summary: `Éléments ${rowCount === 0 ? 0 : offset + 1} à ${offset + rowCount}`,
      }
    }
    case 'page': {
      const page = positiveInt(search.get(PAGE_KEY), 1, 1)
      const size = pagination.perPage ? PAGE_SIZE : undefined
      const hasMore =
        total !== undefined && rowCount > 0
          ? page * (size ?? rowCount) < total
          : size !== undefined
            ? rowCount >= size
            : rowCount > 0
      return {
        hasPrevious: true,
        ...(page > 1 ? { previous: withParam(search, PAGE_KEY, String(page - 1)) } : {}),
        ...(hasMore ? { next: withParam(search, PAGE_KEY, String(page + 1)) } : {}),
        summary: `Page ${page}`,
      }
    }
    case 'cursor': {
      const raw = paramValue(evaluatePath(body, pagination.nextCursor))
      const current = search.get(CURSOR_KEY)
      return {
        hasPrevious: true,
        ...(raw !== undefined ? { next: withParam(search, CURSOR_KEY, raw) } : {}),
        ...(current ? { currentCursor: current } : {}),
      }
    }
    case 'nextUrl': {
      const raw = evaluatePath(body, pagination.next)
      const query = typeof raw === 'string' && raw !== '' ? nextUrlToQuery(raw, ctx.baseUrl, ctx.operationPath) : null
      return {
        hasPrevious: false,
        ...(query ? { next: withParam(search, NEXT_KEY, new URLSearchParams(query).toString()) } : {}),
      }
    }
  }
}

/** Retire de l'URL le curseur (retour à la première page). */
export function withCursor(search: URLSearchParams, cursor: string): URLSearchParams {
  return withParam(search, CURSOR_KEY, cursor === '' ? null : cursor)
}
