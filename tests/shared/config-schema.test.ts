import { describe, expect, it } from 'vitest'
import { parseConfig } from '../../src/shared/config-schema.js'

const pokeapi = () => ({
  version: 1,
  name: 'PokeAPI',
  api: { baseUrl: 'https://pokeapi.co/api/v2' },
  auth: { type: 'none' },
  navigation: [{ page: 'pokemon', label: 'Pokémon', icon: 'list' }],
  pages: [
    {
      id: 'pokemon',
      type: 'list',
      operation: 'GET /pokemon',
      items: '$.results',
      total: '$.count',
      pagination: { style: 'offset', limit: 'limit', offset: 'offset' },
      columns: [{ field: '$.name', label: 'Nom', format: 'text' }],
      rowLink: { page: 'pokemon-detail', params: { name: '$.name' } },
    },
    {
      id: 'pokemon-detail',
      type: 'detail',
      operation: 'GET /pokemon/{name}',
      sections: [
        { label: 'Profil', fields: [{ field: '$.sprites.front_default', label: 'Image', format: 'image' }] },
      ],
    },
  ],
})

describe('parseConfig', () => {
  it('accepte l’exemple PokeAPI', () => {
    const r = parseConfig(pokeapi())
    expect(r.ok).toBe(true)
  })

  it('refuse un format inconnu avec un chemin lisible', () => {
    const c = pokeapi()
    ;(c.pages[0] as { columns: { format: string }[] }).columns[0]!.format = 'html'
    const r = parseConfig(c)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.errors.some((e) => e.startsWith('pages.0.columns.0.format : '))).toBe(true)
  })

  it('refuse une baseUrl non http(s)', () => {
    const c = pokeapi()
    c.api.baseUrl = 'file:///etc'
    const r = parseConfig(c)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.errors.some((e) => e.startsWith('api.baseUrl : '))).toBe(true)
  })

  it('refuse un champ inconnu', () => {
    const r = parseConfig({ ...pokeapi(), extra: 1 })
    expect(r.ok).toBe(false)
  })

  it('refuse un JSONPath invalide', () => {
    const c = pokeapi()
    ;(c.pages[0] as { items: string }).items = '$..results'
    const r = parseConfig(c)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.errors.some((e) => e.startsWith('pages.0.items : '))).toBe(true)
  })

  it('refuse une opération mal formée', () => {
    const c = pokeapi()
    ;(c.pages[1] as { operation: string }).operation = 'FETCH /x'
    expect(parseConfig(c).ok).toBe(false)
  })

  it('valide chaque style de pagination', () => {
    const base = pokeapi()
    const page = base.pages[0] as { pagination: unknown }
    for (const p of [
      { style: 'page', page: 'page', perPage: 'per_page' },
      { style: 'cursor', cursor: 'cursor', nextCursor: '$.next' },
      { style: 'nextUrl', next: '$.next' },
    ]) {
      page.pagination = p
      expect(parseConfig(base).ok).toBe(true)
    }
    page.pagination = { style: 'cursor', cursor: 'c', nextCursor: '$..x' }
    expect(parseConfig(base).ok).toBe(false)
  })

  it('accepte form, action et les modes d’authentification', () => {
    const c = {
      ...pokeapi(),
      auth: { type: 'apiKey', in: 'header', name: 'x-api-key' },
      pages: [
        {
          id: 'f', type: 'form', operation: 'POST /things',
          fields: [{ name: 'n', label: 'N', input: 'text', required: true }],
        },
        { id: 'a', type: 'action', operation: 'DELETE /things/{id}', label: 'Supprimer', confirm: true },
      ],
      navigation: [],
    }
    expect(parseConfig(c).ok).toBe(true)
  })

  it('refuse un apiKey sans nom et un type d’auth inconnu', () => {
    expect(parseConfig({ ...pokeapi(), auth: { type: 'apiKey', in: 'header' } }).ok).toBe(false)
    expect(parseConfig({ ...pokeapi(), auth: { type: 'oauth' } }).ok).toBe(false)
  })

  it('refuse une version autre que 1 et une entrée non objet', () => {
    expect(parseConfig({ ...pokeapi(), version: 2 }).ok).toBe(false)
    expect(parseConfig(null).ok).toBe(false)
  })
})
