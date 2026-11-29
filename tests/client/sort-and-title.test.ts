import { describe, expect, it } from 'vitest'
import { pageTitle } from '../../src/client/renderer/page-title.js'
import { sortRows } from '../../src/client/renderer/sort-rows.js'
import type { ApivoltConfig, Page } from '../../src/shared/config-schema.js'

describe('sortRows', () => {
  const names = (rows: unknown[]) => rows.map((r) => (r as { n?: unknown }).n)
  it('texte : ordre alphabétique français, chiffres naturels', () => {
    const rows = [{ n: 'zèbre' }, { n: 'Été' }, { n: 'item10' }, { n: 'item2' }, { n: 'abeille' }]
    expect(names(sortRows(rows, { field: '$.n', direction: 'asc' }))).toEqual(['abeille', 'Été', 'item2', 'item10', 'zèbre'])
    expect(names(sortRows(rows, { field: '$.n', direction: 'desc' }))).toEqual(['zèbre', 'item10', 'item2', 'Été', 'abeille'])
  })
  it('nombres comparés numériquement, valeurs absentes toujours à la fin', () => {
    const rows = [{ n: 10 }, {}, { n: 9 }, { n: null }, { n: 100 }]
    expect(names(sortRows(rows, { field: '$.n', direction: 'asc' }))).toEqual([9, 10, 100, undefined, null])
    expect(names(sortRows(rows, { field: '$.n', direction: 'desc' }))).toEqual([100, 10, 9, undefined, null])
  })
  it('stable, sans mutation de l’entrée ; sans tri, ordre conservé', () => {
    const rows = [
      { n: 'a', k: 1 },
      { n: 'a', k: 2 },
      { n: 'a', k: 3 },
    ]
    expect(sortRows(rows, { field: '$.n', direction: 'desc' })).toEqual(rows)
    const input = [{ n: 'b' }, { n: 'a' }]
    sortRows(input, { field: '$.n', direction: 'asc' })
    expect(input[0]).toEqual({ n: 'b' })
    expect(sortRows(input, undefined)).toBe(input)
  })
})

describe('pageTitle', () => {
  const base: ApivoltConfig = {
    version: 1,
    name: 'X',
    api: { baseUrl: 'https://a.example.com' },
    auth: { type: 'none' },
    navigation: [{ page: 'get-pokemon', label: 'Pokémon' }],
    pages: [],
  }
  const list: Page = { id: 'get-pokemon', type: 'list', operation: 'GET /api/v2/pokemon/', items: '$', columns: [] }
  const detail: Page = { id: 'get-pokemon-id', type: 'detail', operation: 'GET /api/v2/pokemon/{id}/', sections: [] }
  const action: Page = { id: 'post-reset', type: 'action', operation: 'POST /reset', label: 'Tout réinitialiser', confirm: true }
  const form: Page = { id: 'post-things', type: 'form', operation: 'POST /things', fields: [] }

  it('libellé de navigation en priorité', () => expect(pageTitle(base, list)).toBe('Pokémon'))
  it('détail hors navigation : jamais l’identifiant brut', () => {
    const t = pageTitle(base, detail)
    expect(t).not.toContain('get-pokemon-id')
    expect(t).toBe('Détail : pokemon')
  })
  it('action : son libellé ; formulaire : dérivé de l’opération', () => {
    expect(pageTitle(base, action)).toBe('Tout réinitialiser')
    expect(pageTitle(base, form)).toBe('Formulaire : things')
  })
})
