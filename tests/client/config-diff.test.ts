import { describe, expect, it } from 'vitest'
import { changedPageIds, diffConfigs } from '../../src/client/renderer/config-diff.js'
import { formatVersionName } from '../../src/client/version-date.js'
import type { ApivoltConfig } from '../../src/shared/config-schema.js'

const base: ApivoltConfig = {
  version: 1,
  name: 'API',
  api: { baseUrl: 'https://api.example.com' },
  auth: { type: 'none' },
  navigation: [
    { page: 'items', label: 'Éléments' },
    { page: 'users', label: 'Utilisateurs' },
  ],
  pages: [
    {
      id: 'items',
      type: 'list',
      operation: 'GET /items',
      items: '$',
      columns: [
        { field: '$.id', label: 'Id', format: 'text' },
        { field: '$.name', label: 'Nom', format: 'text' },
        { field: '$.price', label: 'Prix', format: 'number' },
      ],
      sort: { field: '$.name', direction: 'asc' },
    },
    { id: 'users', type: 'action', operation: 'POST /users/sync', label: 'Synchroniser', confirm: false },
  ],
}

function clone(): ApivoltConfig {
  return structuredClone(base)
}

function listPage(c: ApivoltConfig) {
  const p = c.pages[0]
  if (p?.type !== 'list') throw new Error('attendu : liste')
  return p
}

describe('diffConfigs', () => {
  it('configs identiques : aucun changement', () => {
    expect(diffConfigs(base, clone())).toEqual([])
    expect(changedPageIds(base, clone())).toEqual([])
  })

  it('colonnes ajoutées, retirées, libellé et format modifiés', () => {
    const after = clone()
    const page = listPage(after)
    page.columns = [
      { field: '$.id', label: 'Identifiant', format: 'text' },
      { field: '$.price', label: 'Prix', format: 'badge' },
      { field: '$.stock', label: 'Stock', format: 'number' },
    ]
    const text = JSON.stringify(diffConfigs(base, after))
    expect(text).toContain('Colonne ajoutée : « Stock »')
    expect(text).toContain('Colonne retirée : « Nom »')
    expect(text).toContain('« Id » devient « Identifiant »')
    expect(text).toContain('format de « Prix » : nombre → badge')
    expect(changedPageIds(base, after)).toEqual(['items'])
  })

  it('colonnes réordonnées et tri modifié', () => {
    const after = clone()
    const page = listPage(after)
    page.columns = [page.columns[2]!, page.columns[0]!, page.columns[1]!]
    page.sort = { field: '$.price', direction: 'desc' }
    const text = JSON.stringify(diffConfigs(base, after))
    expect(text).toContain('Colonnes réordonnées')
    expect(text).toContain('Tri')
    expect(text).toContain('décroissant')
  })

  it('pages ajoutée et retirée, navigation modifiée', () => {
    const after = clone()
    after.pages = [after.pages[0]!, { id: 'new', type: 'action', operation: 'POST /x', label: 'X', confirm: false }]
    after.navigation = [{ page: 'new', label: 'Nouveau' }, { page: 'items', label: 'Articles' }]
    const text = JSON.stringify(diffConfigs(base, after))
    expect(text).toContain('Page ajoutée')
    expect(text).toContain('Page retirée')
    expect(text).toContain('Navigation')
    expect(text).toContain('« Éléments » devient « Articles »')
  })

  it('changement non reconnu : autres changements', () => {
    const after = clone()
    const page = listPage(after)
    page.items = '$.data'
    const changes = diffConfigs(base, after)
    expect(changes.length).toBeGreaterThan(0)
    const other = clone()
    other.api = { baseUrl: 'https://autre.example.org' }
    expect(JSON.stringify(diffConfigs(base, other))).toContain('autres changements')
  })

  it('ordre des clés sans effet', () => {
    const after = JSON.parse(JSON.stringify({ pages: base.pages, navigation: base.navigation, auth: base.auth, api: base.api, name: base.name, version: 1 })) as ApivoltConfig
    expect(diffConfigs(base, after)).toEqual([])
  })
})

describe('formatVersionName', () => {
  it('date lisible en français', () => {
    const text = formatVersionName('2026-11-28T10-20-30.123Z.json')
    expect(text).toMatch(/2026/)
    expect(text).toMatch(/novembre/)
  })
  it('suffixe numérique accepté ; nom illisible renvoyé tel quel', () => {
    expect(formatVersionName('2026-11-28T10-20-30.123Z002.json')).toMatch(/novembre/)
    expect(formatVersionName('bizarre.json')).toBe('bizarre.json')
  })
})
