import { describe, expect, it } from 'vitest'
import { nextUrlToQuery } from '../../src/client/renderer/next-url.js'

const base = 'https://pokeapi.co'
const op = '/api/v2/pokemon/'

describe('nextUrlToQuery', () => {
  it('même hôte et même chemin → tous les paramètres de requête', () => {
    expect(nextUrlToQuery('https://pokeapi.co/api/v2/pokemon/?offset=20&limit=20', base, op)).toEqual({
      offset: '20',
      limit: '20',
    })
  })

  it('tolère le slash final manquant', () => {
    expect(nextUrlToQuery('https://pokeapi.co/api/v2/pokemon?offset=20', base, op)).toEqual({ offset: '20' })
  })

  it('autre hôte → null', () => {
    expect(nextUrlToQuery('https://evil.example/api/v2/pokemon/?offset=20', base, op)).toBeNull()
  })

  it('autre port → null', () => {
    expect(nextUrlToQuery('https://pokeapi.co:8443/api/v2/pokemon/?offset=20', base, op)).toBeNull()
  })

  it('autre chemin → null', () => {
    expect(nextUrlToQuery('https://pokeapi.co/api/v2/berry/?offset=20', base, op)).toBeNull()
  })

  it('autre schéma → null', () => {
    expect(nextUrlToQuery('http://pokeapi.co/api/v2/pokemon/?offset=20', base, op)).toBeNull()
  })

  it('baseUrl avec chemin : chemin de base + opération', () => {
    expect(nextUrlToQuery('https://api.example.com/v1/items?page=2', 'https://api.example.com/v1', '/items')).toEqual({
      page: '2',
    })
    expect(nextUrlToQuery('https://api.example.com/items?page=2', 'https://api.example.com/v1', '/items')).toBeNull()
  })

  it('valeur non URL → null', () => {
    expect(nextUrlToQuery('pas une url', base, op)).toBeNull()
  })
})
