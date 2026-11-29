import { describe, expect, it } from 'vitest'
import { checkConfigConsistency } from '../../src/shared/config-checks.js'
import type { ApivoltConfig } from '../../src/shared/config-schema.js'
import { listOperations, type OpenApiDoc } from '../../src/shared/operations.js'

const spec = {
  openapi: '3.0.0',
  info: { title: 't', version: '1' },
  paths: {
    '/items': { get: { responses: {} }, post: { responses: {} } },
    '/items/{id}': { get: { responses: {} }, delete: { responses: {} } },
  },
} as unknown as OpenApiDoc

const base = (): ApivoltConfig => ({
  version: 1,
  name: 'x',
  api: { baseUrl: 'https://api.example.com' },
  auth: { type: 'none' },
  navigation: [{ page: 'items', label: 'Items' }],
  pages: [
    {
      id: 'items',
      type: 'list',
      operation: 'GET /items',
      items: '$.results',
      columns: [{ field: '$.name', label: 'Nom', format: 'text' }],
      rowLink: { page: 'item', params: { id: '$.id' } },
    },
    { id: 'item', type: 'detail', operation: 'GET /items/{id}', sections: [] },
    { id: 'del', type: 'action', operation: 'DELETE /items/{id}', label: 'Supprimer', confirm: true },
  ],
})

describe('listOperations', () => {
  it('liste méthode + chemin', () => {
    expect(listOperations(spec).map((o) => o.key)).toEqual([
      'GET /items',
      'POST /items',
      'GET /items/{id}',
      'DELETE /items/{id}',
    ])
  })
})

describe('checkConfigConsistency', () => {
  it('config cohérente : aucun message', () => {
    expect(checkConfigConsistency(base(), spec)).toEqual([])
  })

  it('opération inexistante', () => {
    const c = base()
    c.pages[1] = { id: 'item', type: 'detail', operation: 'GET /nope', sections: [] }
    expect(checkConfigConsistency(c, spec)).toEqual([expect.stringContaining('GET /nope')])
  })

  it('opération avec // ou .. : inexistante', () => {
    const c = base()
    c.pages[1] = { id: 'item', type: 'detail', operation: 'GET /items/../admin', sections: [] }
    c.pages[2] = { id: 'del', type: 'action', operation: 'DELETE //items', label: 'x', confirm: true }
    expect(checkConfigConsistency(c, spec)).toHaveLength(2)
  })

  it('page liste ou détail liée à une opération non GET (appelée à l’affichage)', () => {
    const c = base()
    c.pages[0] = { ...(c.pages[0] as Extract<ApivoltConfig['pages'][number], { type: 'list' }>), operation: 'POST /items' }
    c.pages[1] = { id: 'item', type: 'detail', operation: 'DELETE /items/{id}', sections: [] }
    const problems = checkConfigConsistency(c, spec)
    expect(problems).toEqual([
      expect.stringMatching(/page "items" : .*GET/),
      expect.stringMatching(/page "item" : .*GET/),
    ])
  })

  it('page de rowLink inexistante', () => {
    const c = base()
    ;(c.pages[0] as { rowLink: { page: string } }).rowLink.page = 'ghost'
    expect(checkConfigConsistency(c, spec)).toEqual([expect.stringContaining('ghost')])
  })

  it('page de navigation inexistante', () => {
    const c = base()
    c.navigation.push({ page: 'ghost', label: 'G' })
    expect(checkConfigConsistency(c, spec)).toEqual([expect.stringContaining('ghost')])
  })

  it('DELETE sans confirmation', () => {
    const c = base()
    ;(c.pages[2] as { confirm: boolean }).confirm = false
    expect(checkConfigConsistency(c, spec)).toEqual([expect.stringContaining('confirm')])
  })

  it('identifiants de page en double', () => {
    const c = base()
    c.pages.push({ id: 'item', type: 'detail', operation: 'GET /items/{id}', sections: [] })
    expect(checkConfigConsistency(c, spec)).toEqual([expect.stringContaining('en double')])
  })

  it('baseUrl avec identifiants', () => {
    const c = base()
    c.api.baseUrl = 'https://user:pass@api.example.com'
    expect(checkConfigConsistency(c, spec)).toEqual([expect.stringContaining('identifiants')])
  })

  it('JSONPath de plus de 200 caractères', () => {
    const c = base()
    ;(c.pages[0] as { items: string }).items = '$.' + 'a'.repeat(200)
    expect(checkConfigConsistency(c, spec)).toEqual([expect.stringContaining('trop long')])
  })
})
