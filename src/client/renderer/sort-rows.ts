import type { ListPage } from '../../shared/config-schema.js'
import { evaluatePath } from '../../shared/json-path.js'

const collator = new Intl.Collator('fr', { numeric: true })

const isAbsent = (v: unknown) => v === undefined || v === null

function compare(a: unknown, b: unknown): number {
  if (typeof a === 'number' && typeof b === 'number') return a - b
  return collator.compare(typeof a === 'string' ? a : JSON.stringify(a), typeof b === 'string' ? b : JSON.stringify(b))
}

/**
 * Tri côté client des lignes de la page courante (config `sort`). Stable, sans modifier l'entrée ; les valeurs
 * absentes vont toujours à la fin, quel que soit le sens.
 */
export function sortRows(rows: unknown[], sort: ListPage['sort']): unknown[] {
  if (!sort) return rows
  const sign = sort.direction === 'desc' ? -1 : 1
  return rows
    .map((row) => ({ row, key: evaluatePath(row, sort.field) }))
    .sort((a, b) => {
      const absentA = isAbsent(a.key)
      const absentB = isAbsent(b.key)
      if (absentA || absentB) return absentA === absentB ? 0 : absentA ? 1 : -1
      return sign * compare(a.key, b.key)
    })
    .map((entry) => entry.row)
}
