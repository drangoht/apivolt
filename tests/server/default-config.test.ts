import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { buildDefaultConfig } from '../../src/server/defaults/default-config.js'
import { detectPagination } from '../../src/server/defaults/pagination.js'
import { importSpec } from '../../src/server/spec/import-spec.js'
import { checkConfigConsistency } from '../../src/shared/config-checks.js'
import { parseConfig, type ApivoltConfig, type Page } from '../../src/shared/config-schema.js'
import type { OpenApiDoc } from '../../src/shared/operations.js'

const samples = path.resolve(import.meta.dirname, '../../openapi-samples')
const SAMPLES = {
  pokeapi: 'pokeapi.yml',
  giphy: 'giphy-openapi.json',
  catapi: 'catapi.yaml',
  trefle: 'trefle-io.yaml',
} as const
type SampleName = keyof typeof SAMPLES

const specs = {} as Record<SampleName, OpenApiDoc>
beforeAll(async () => {
  for (const [name, file] of Object.entries(SAMPLES) as [SampleName, string][]) {
    specs[name] = await importSpec(await readFile(path.join(samples, file), 'utf8'))
  }
})

function pageFor(config: ApivoltConfig, operation: string): Page {
  const page = config.pages.find((p) => p.operation === operation)
  if (!page) throw new Error(`aucune page pour ${operation}`)
  return page
}

function minimal(paths: Record<string, unknown>, extra: Record<string, unknown> = {}): OpenApiDoc {
  return {
    openapi: '3.0.0',
    info: { title: 't', version: '1' },
    servers: [{ url: 'https://api.example.com' }],
    paths,
    ...extra,
  } as unknown as OpenApiDoc
}

function jsonResponse(schema: unknown) {
  return { '200': { description: 'ok', content: { 'application/json': { schema } } } }
}

describe('buildDefaultConfig — specs d’exemple', () => {
  for (const name of Object.keys(SAMPLES) as SampleName[]) {
    it(`${name} : config valide, cohérente et stable`, () => {
      const config = buildDefaultConfig(specs[name], name)
      const parsed = parseConfig(config)
      expect(parsed.ok ? [] : parsed.errors).toEqual([])
      expect(checkConfigConsistency(config, specs[name])).toEqual([])
      expect(config.navigation.length).toBeGreaterThan(0)
      expect(buildDefaultConfig(specs[name], name)).toEqual(config)
      expect(config).toMatchSnapshot()
    })
  }

  it('PokeAPI : liste paginée des Pokémon reliée au détail', () => {
    const config = buildDefaultConfig(specs.pokeapi, 'PokeAPI')
    expect(config.name).toBe('PokeAPI')
    expect(config.api.baseUrl).toBe('https://pokeapi.co')
    expect(config.auth).toEqual({ type: 'none' })

    const list = pageFor(config, 'GET /api/v2/pokemon/')
    expect(list.type).toBe('list')
    if (list.type !== 'list') return
    expect(list.id).toBe('get-pokemon')
    expect(list.items).toBe('$.results')
    expect(list.total).toBe('$.count')
    expect(list.pagination).toEqual({ style: 'offset', limit: 'limit', offset: 'offset' })
    expect(list.columns.map((c) => c.field)).toEqual(['$.name', '$.url'])
    const detail = pageFor(config, 'GET /api/v2/pokemon/{id}/')
    expect(detail.type).toBe('detail')
    expect(detail.id).toBe('get-pokemon-id')
    expect(list.rowLink).toEqual({ page: detail.id, params: { id: '$.name' } })
    expect(config.navigation).toContainEqual({ page: 'get-pokemon', label: 'Pokemon' })
    expect(config.pages.filter((p) => p.type === 'list')).toHaveLength(48)
    expect(config.pages.filter((p) => p.type === 'detail')).toHaveLength(48)
  })

  it('Giphy : clé d’API en paramètre de requête, recherche paginée avec image', () => {
    const config = buildDefaultConfig(specs.giphy, 'Giphy')
    expect(config.api.baseUrl).toBe('https://api.giphy.com/v1')
    expect(config.auth).toEqual({ type: 'apiKey', in: 'query', name: 'api_key' })

    const search = pageFor(config, 'GET /gifs/search')
    expect(search.type).toBe('list')
    if (search.type !== 'list') return
    expect(search.items).toBe('$.data')
    expect(search.total).toBe('$.pagination.total_count')
    expect(search.pagination).toEqual({ style: 'offset', limit: 'limit', offset: 'offset' })
    expect(search.rowLink).toEqual({ page: 'get-gifs-gifid', params: { gifId: '$.id' } })
    expect(search.columns.length).toBeLessThanOrEqual(6)
    expect(search.columns[0]).toMatchObject({ format: 'image' })
    expect(search.columns.find((c) => c.field === '$.create_datetime')).toMatchObject({ format: 'date' })
    expect(search.columns.find((c) => c.field === '$.bitly_url')).toMatchObject({ format: 'link' })

    expect(pageFor(config, 'GET /gifs/random').type).toBe('detail')
    expect(config.navigation.map((n) => n.label)).toContain('Random GIF')
  })

  it('The Cat API : schémas déduits des exemples, actions DELETE confirmées', () => {
    const config = buildDefaultConfig(specs.catapi, 'The Cat API')
    expect(config.auth).toEqual({ type: 'apiKey', in: 'header', name: 'X-API-KEY' })

    const breeds = pageFor(config, 'GET /breeds')
    expect(breeds.type).toBe('list')
    if (breeds.type !== 'list') return
    expect(breeds.items).toBe('$')
    expect(breeds.pagination).toEqual({ style: 'page', page: 'page', perPage: 'limit' })
    expect(breeds.columns.map((c) => c.field)).toContain('$.name')
    expect(breeds.rowLink).toEqual({ page: 'get-breeds-breed-id', params: { breed_id: '$.id' } })

    const images = pageFor(config, 'GET /images/')
    expect(images.type === 'list' && images.columns.find((c) => c.field === '$.url')).toMatchObject({
      format: 'image',
    })
    // L'exemple de /images/search est un seul objet image : page détail, pas de liste devinée.
    expect(pageFor(config, 'GET /images/search').type).toBe('detail')

    const del = pageFor(config, 'DELETE /favourites/{favourite_id}')
    expect(del).toMatchObject({ type: 'action', label: 'Supprimer', confirm: true })
    for (const page of config.pages) {
      if (page.operation.startsWith('DELETE ')) expect(page).toMatchObject({ type: 'action', confirm: true })
    }
  })

  it('Trefle : variables de serveur résolues, pagination par page, formulaire', () => {
    const config = buildDefaultConfig(specs.trefle, 'Trefle')
    expect(config.api.baseUrl).not.toMatch(/[{}]/)
    expect(config.api.baseUrl).toBe('http://trefle.io')
    expect(config.api.serverVariables).toEqual({ defaultHost: 'trefle.io' })
    expect(config.auth).toEqual({ type: 'bearer' })

    const plants = pageFor(config, 'GET /api/v1/plants')
    expect(plants.type).toBe('list')
    if (plants.type !== 'list') return
    expect(plants.items).toBe('$.data')
    expect(plants.total).toBe('$.meta.total')
    expect(plants.pagination).toEqual({ style: 'page', page: 'page' })
    expect(plants.rowLink).toEqual({ page: 'get-v1-plants-id', params: { id: '$.id' } })

    const report = pageFor(config, 'POST /api/v1/plants/{id}/report')
    expect(report.type).toBe('form')
    if (report.type !== 'form') return
    expect(report.fields.map((f) => f.name)).toContain('notes')
  })

  it('Trefle : config produite en moins de 2 s', () => {
    const start = performance.now()
    buildDefaultConfig(specs.trefle, 'Trefle')
    expect(performance.now() - start).toBeLessThan(2000)
  })
})

describe('buildDefaultConfig — règles', () => {
  it('déduit les formats et les colonnes (6 champs scalaires au plus)', () => {
    const item = {
      type: 'object',
      properties: {
        id: { type: 'integer' },
        title: { type: 'string' },
        tags: { type: 'array', items: { type: 'string' } },
        active: { type: 'boolean' },
        created: { type: 'string', format: 'date-time' },
        homepage: { type: 'string', format: 'uri' },
        price: { type: 'number' },
        'odd key': { type: 'string' },
        extra: { type: 'string' },
      },
    }
    const config = buildDefaultConfig(minimal({ '/things': { get: { responses: jsonResponse({ type: 'array', items: item }) } } }), 't')
    const list = pageFor(config, 'GET /things')
    expect(list.type === 'list' && list.columns).toEqual([
      { field: '$.id', label: 'Id', format: 'number' },
      { field: '$.title', label: 'Title', format: 'text' },
      { field: '$.active', label: 'Active', format: 'boolean' },
      { field: '$.created', label: 'Created', format: 'date' },
      { field: '$.homepage', label: 'Homepage', format: 'link' },
      { field: '$.price', label: 'Price', format: 'number' },
    ])
  })

  it('reconnaît une image et passe les clés exotiques entre crochets', () => {
    const config = buildDefaultConfig(
      minimal({
        '/things/{id}': {
          get: {
            parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
            responses: jsonResponse({
              type: 'object',
              properties: {
                image_url: { type: 'string', format: 'uri' },
                'nom affiché': { type: 'string' },
              },
            }),
          },
        },
      }),
      't',
    )
    const detail = pageFor(config, 'GET /things/{id}')
    expect(detail.type === 'detail' && detail.sections[0]!.fields).toEqual([
      { field: '$.image_url', label: 'Image url', format: 'image' },
      { field: "$['nom affiché']", label: 'Nom affiché', format: 'text' },
    ])
  })

  it('formulaire : champs du corps typés, obligatoires et listes de choix', () => {
    const config = buildDefaultConfig(
      minimal({
        '/things': {
          post: {
            requestBody: {
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    required: ['name'],
                    properties: {
                      name: { type: 'string' },
                      count: { type: 'integer' },
                      kind: { type: 'string', enum: ['a', 'b'] },
                      done: { type: 'boolean' },
                      due: { type: 'string', format: 'date' },
                      description: { type: 'string' },
                      nested: { type: 'object', properties: { x: { type: 'string' } } },
                    },
                  },
                },
              },
            },
            responses: { '201': { description: 'ok' } },
          },
        },
      }),
      't',
    )
    const form = pageFor(config, 'POST /things')
    expect(form.type === 'form' && form.fields).toEqual([
      { name: 'name', label: 'Name', input: 'text', required: true },
      { name: 'count', label: 'Count', input: 'number', required: false },
      { name: 'kind', label: 'Kind', input: 'select', required: false, options: ['a', 'b'] },
      { name: 'done', label: 'Done', input: 'checkbox', required: false },
      { name: 'due', label: 'Due', input: 'date', required: false },
      { name: 'description', label: 'Description', input: 'textarea', required: false },
    ])
    expect(config.navigation).toEqual([{ page: form.id, label: 'Créer : Things' }])
  })

  it('ne plante pas sur une référence circulaire laissée en $ref (schéma opaque)', () => {
    const node: Record<string, unknown> = { type: 'object', properties: { id: { type: 'integer' } } }
    ;(node.properties as Record<string, unknown>).parent = { $ref: '#/components/schemas/Node' }
    const config = buildDefaultConfig(
      minimal({
        '/nodes': { get: { responses: jsonResponse({ type: 'array', items: node }) } },
        '/loop': { get: { responses: jsonResponse({ $ref: '#/components/schemas/Node' }) } },
      }),
      't',
    )
    const list = pageFor(config, 'GET /nodes')
    expect(list.type === 'list' && list.columns.map((c) => c.field)).toEqual(['$.id'])
    const loop = pageFor(config, 'GET /loop')
    expect(loop).toMatchObject({ type: 'detail', sections: [{ fields: [{ field: '$', format: 'json' }] }] })
  })

  const limitOffset = [
    { in: 'query', name: 'limit', schema: { type: 'integer' } },
    { in: 'query', name: 'offset', schema: { type: 'integer' } },
  ]

  it('limit + offset sans aucun schéma de réponse → enveloppe { count, results: [{ name, url }] } supposée', () => {
    const config = buildDefaultConfig(
      minimal({
        '/things': { get: { parameters: limitOffset, responses: { '200': { description: 'ok' } } } },
        '/things/{id}': {
          get: {
            parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
            responses: { '200': { description: 'ok' } },
          },
        },
      }),
      't',
    )
    expect(pageFor(config, 'GET /things')).toMatchObject({
      type: 'list',
      items: '$.results',
      total: '$.count',
      rowLink: { page: 'get-things-id', params: { id: '$.name' } },
    })
  })

  it('limit + offset avec un schéma JSON opaque ($ref circulaire) → rien d’inventé', () => {
    const config = buildDefaultConfig(
      minimal({
        '/things': {
          get: { parameters: limitOffset, responses: jsonResponse({ $ref: '#/components/schemas/Loop' }) },
        },
      }),
      't',
    )
    expect(pageFor(config, 'GET /things')).toEqual({
      id: 'get-things',
      type: 'detail',
      operation: 'GET /things',
      sections: [{ label: 'Réponse', fields: [{ field: '$', label: 'Réponse', format: 'json' }] }],
    })
  })

  it('objet portant un id, même paginé → une ressource (détail), pas une liste devinée', () => {
    const config = buildDefaultConfig(
      minimal({
        '/thing': {
          get: {
            parameters: [{ in: 'query', name: 'page', schema: { type: 'integer' } }],
            responses: jsonResponse({
              type: 'object',
              properties: { id: { type: 'string' }, tags: { type: 'array', items: { type: 'string' } } },
            }),
          },
        },
      }),
      't',
    )
    expect(pageFor(config, 'GET /thing').type).toBe('detail')
  })

  it('identifiants de page uniques et au format [a-z0-9-]', () => {
    const ok = { get: { responses: jsonResponse({ type: 'array', items: { type: 'string' } }) } }
    const config = buildDefaultConfig(minimal({ '/a_b': ok, '/a-b': ok, '/A B': ok }), 't')
    const ids = config.pages.map((p) => p.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const id of ids) expect(id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/)
  })

  it('URL de serveur relative ou absente → https://example.invalid', () => {
    const relative = buildDefaultConfig(minimal({}, { servers: [{ url: '/api/v2/' }] }), 't')
    expect(relative.api.baseUrl).toBe('https://example.invalid/api/v2')
    const none = buildDefaultConfig({ ...minimal({}), servers: undefined } as OpenApiDoc, 't')
    expect(none.api.baseUrl).toBe('https://example.invalid')
  })

  it('spec téléchargée : serveur relatif ou absent résolu par rapport à son URL', () => {
    const specUrl = new URL('https://petstore3.swagger.io/api/v3/openapi.json')
    const absolute = buildDefaultConfig(minimal({}, { servers: [{ url: '/api/v3' }] }), 't', { specUrl })
    expect(absolute.api.baseUrl).toBe('https://petstore3.swagger.io/api/v3')
    const sibling = buildDefaultConfig(minimal({}, { servers: [{ url: 'v2/' }] }), 't', { specUrl })
    expect(sibling.api.baseUrl).toBe('https://petstore3.swagger.io/api/v3/v2')
    const none = buildDefaultConfig({ ...minimal({}), servers: undefined } as OpenApiDoc, 't', { specUrl })
    expect(none.api.baseUrl).toBe('https://petstore3.swagger.io')
    const full = buildDefaultConfig(minimal({}), 't', { specUrl })
    expect(full.api.baseUrl).toBe('https://api.example.com')
  })

  it('retire les identifiants d’une URL de serveur', () => {
    const config = buildDefaultConfig(minimal({}, { servers: [{ url: 'https://user:pw@api.example.com/v1' }] }), 't')
    expect(config.api.baseUrl).toBe('https://api.example.com/v1')
  })

  it('auth : premier schéma pris en charge, sinon none', () => {
    const auth = (schemes: Record<string, unknown>) =>
      buildDefaultConfig(minimal({}, { components: { securitySchemes: schemes } }), 't').auth
    expect(auth({ o: { type: 'oauth2', flows: {} }, b: { type: 'http', scheme: 'basic' } })).toEqual({ type: 'basic' })
    expect(auth({ c: { type: 'apiKey', in: 'cookie', name: 'sid' } })).toEqual({ type: 'none' })
    expect(auth({ k: { type: 'apiKey', in: 'header', name: 'X-Key' } })).toEqual({
      type: 'apiKey',
      in: 'header',
      name: 'X-Key',
    })
  })
})

describe('detectPagination', () => {
  const q = (...names: string[]) => ({
    responses: {},
    parameters: names.map((name) => ({ in: 'query', name, schema: { type: 'integer' } })),
  })

  it('limit + offset → offset', () => {
    expect(detectPagination(q('offset', 'limit') as never, undefined)).toEqual({
      style: 'offset',
      limit: 'limit',
      offset: 'offset',
    })
  })

  it('page (+ per_page ou limit) → page', () => {
    expect(detectPagination(q('page', 'per_page') as never, undefined)).toEqual({
      style: 'page',
      page: 'page',
      perPage: 'per_page',
    })
    expect(detectPagination(q('page') as never, undefined)).toEqual({ style: 'page', page: 'page' })
  })

  it('cursor → cursor, avec le chemin du curseur suivant dans la réponse', () => {
    const schema = {
      type: 'object',
      properties: { meta: { type: 'object', properties: { next_cursor: { type: 'string' } } } },
    }
    expect(detectPagination(q('cursor') as never, schema as never)).toEqual({
      style: 'cursor',
      cursor: 'cursor',
      nextCursor: '$.meta.next_cursor',
    })
    expect(detectPagination(q('cursor') as never, undefined)).toBeUndefined()
  })

  it('propriété next de type URI → nextUrl', () => {
    const schema = { type: 'object', properties: { next: { type: 'string', format: 'uri' } } }
    expect(detectPagination(q() as never, schema as never)).toEqual({ style: 'nextUrl', next: '$.next' })
    const plain = { type: 'object', properties: { next: { type: 'boolean' } } }
    expect(detectPagination(q() as never, plain as never)).toBeUndefined()
  })
})
