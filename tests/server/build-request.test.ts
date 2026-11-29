import { describe, expect, it } from 'vitest'
import { buildRelayRequest, RelayRequestError } from '../../src/server/relay/build-request.js'
import type { Project } from '../../src/server/projects/store.js'
import type { Auth } from '../../src/shared/config-schema.js'
import type { OpenApiDoc } from '../../src/shared/operations.js'
import type { RelayInput } from '../../src/shared/relay.js'

const ok = { '200': { description: 'ok' } }
const spec = {
  openapi: '3.0.0',
  info: { title: 't', version: '1' },
  paths: {
    '/pokemon': {
      get: {
        parameters: [
          { name: 'limit', in: 'query', schema: { type: 'integer' } },
          { name: 'tag', in: 'query', schema: { type: 'array', items: { type: 'string' } } },
        ],
        responses: ok,
      },
      post: { requestBody: { content: { 'application/json': { schema: { type: 'object' } } } }, responses: ok },
    },
    '/pokemon/{name}': {
      parameters: [{ name: 'name', in: 'path', required: true, schema: { type: 'string' } }],
      get: { parameters: [{ name: 'lang', in: 'query' }], responses: ok },
      delete: { responses: ok },
    },
    '/{anything}': {
      get: { parameters: [{ name: 'anything', in: 'path', required: true }], responses: ok },
    },
  },
} as unknown as OpenApiDoc

const makeProject = (auth: Auth = { type: 'none' }, baseUrl = 'https://api.example.com/api/v2'): Project => ({
  id: 'p',
  spec,
  config: { version: 1, name: 'P', api: { baseUrl }, auth, navigation: [], pages: [] },
})
const input = (extra: Partial<RelayInput>): RelayInput => ({ projectId: 'p', operation: 'GET /pokemon', ...extra })

describe('buildRelayRequest', () => {
  it('construit l’URL depuis baseUrl et l’opération', () => {
    const req = buildRelayRequest(makeProject(), input({ query: { limit: '20' } }))
    expect(req.method).toBe('GET')
    expect(req.url.href).toBe('https://api.example.com/api/v2/pokemon?limit=20')
    expect(req.headers.get('accept')).toBe('application/json')
    expect(req.body).toBeUndefined()
  })

  it('accepte un baseUrl terminé par /', () => {
    const req = buildRelayRequest(makeProject({ type: 'none' }, 'https://api.example.com/api/v2/'), input({}))
    expect(req.url.href).toBe('https://api.example.com/api/v2/pokemon')
  })

  it('refuse une opération absente de la spec', () => {
    expect(() => buildRelayRequest(makeProject(), input({ operation: 'GET /admin' }))).toThrow(RelayRequestError)
    expect(() => buildRelayRequest(makeProject(), input({ operation: 'PUT /pokemon' }))).toThrow(RelayRequestError)
  })

  it('ignore les paramètres de requête non déclarés et répète les tableaux', () => {
    const req = buildRelayRequest(makeProject(), input({ query: { limit: '5', admin: 'true', tag: ['a', 'b'] } }))
    expect(req.url.searchParams.get('admin')).toBeNull()
    expect(req.url.searchParams.getAll('tag')).toEqual(['a', 'b'])
    expect(req.url.searchParams.get('limit')).toBe('5')
  })

  it('remplace les paramètres de chemin déclarés au niveau du chemin et ignore les autres', () => {
    const req = buildRelayRequest(
      makeProject(),
      input({ operation: 'GET /pokemon/{name}', pathParams: { name: 'pikachu', other: 'x' }, query: { lang: 'fr' } }),
    )
    expect(req.url.href).toBe('https://api.example.com/api/v2/pokemon/pikachu?lang=fr')
  })

  it.each([
    ['../admin', '/api/v2/pokemon/..%2Fadmin'],
    ['a/b c', '/api/v2/pokemon/a%2Fb%20c'],
    ['%2e%2e', '/api/v2/pokemon/%252e%252e'],
    ['..\\admin', '/api/v2/pokemon/..%5Cadmin'],
    ['x?admin=1#frag', '/api/v2/pokemon/x%3Fadmin%3D1%23frag'],
    ['//evil.example', '/api/v2/pokemon/%2F%2Fevil.example'],
  ])('encode le paramètre de chemin %j et reste sous baseUrl', (name, pathname) => {
    const req = buildRelayRequest(makeProject(), input({ operation: 'GET /pokemon/{name}', pathParams: { name } }))
    expect(req.url.origin).toBe('https://api.example.com')
    expect(req.url.pathname).toBe(pathname)
    expect(req.url.search).toBe('')
    expect(req.url.hash).toBe('')
  })

  it.each([['..'], ['.'], ['']])('refuse le paramètre de chemin %j (segment point ou vide)', (anything) => {
    expect(() =>
      buildRelayRequest(makeProject(), input({ operation: 'GET /{anything}', pathParams: { anything } })),
    ).toThrow(RelayRequestError)
  })

  it('refuse un paramètre de chemin manquant', () => {
    expect(() => buildRelayRequest(makeProject(), input({ operation: 'GET /pokemon/{name}' }))).toThrow(
      RelayRequestError,
    )
  })

  it('refuse un chemin de spec qui sortirait de baseUrl', () => {
    const evil = {
      ...spec,
      paths: { '/../../admin': { get: { responses: ok } }, '//evil.example/x': { get: { responses: ok } } },
    } as unknown as OpenApiDoc
    const project = { ...makeProject(), spec: evil }
    expect(() => buildRelayRequest(project, input({ operation: 'GET /../../admin' }))).toThrow(RelayRequestError)
    const req = buildRelayRequest(project, input({ operation: 'GET //evil.example/x' }))
    expect(req.url.origin).toBe('https://api.example.com')
    expect(req.url.pathname.startsWith('/api/v2/')).toBe(true)
  })

  it('n’accepte pas une base qui ne serait qu’un préfixe de segment (/api/v2 contre /api/v2evil)', () => {
    const evil = { ...spec, paths: { '/../v2evil': { get: { responses: ok } } } } as unknown as OpenApiDoc
    const project = { ...makeProject(), spec: evil }
    expect(() => buildRelayRequest(project, input({ operation: 'GET /../v2evil' }))).toThrow(RelayRequestError)
  })

  it('envoie le corps JSON seulement pour une opération avec corps', () => {
    const post = buildRelayRequest(makeProject(), input({ operation: 'POST /pokemon', body: { a: 1 } }))
    expect(post.body).toBe('{"a":1}')
    expect(post.headers.get('content-type')).toBe('application/json')
    const get = buildRelayRequest(makeProject(), input({ body: { a: 1 } }))
    expect(get.body).toBeUndefined()
    expect(get.headers.get('content-type')).toBeNull()
  })

  it('auth none : aucun identifiant transmis', () => {
    const req = buildRelayRequest(makeProject(), input({ credential: 'secret' }))
    expect(req.headers.get('authorization')).toBeNull()
    expect(req.url.href).not.toContain('secret')
  })

  it('auth bearer', () => {
    const req = buildRelayRequest(makeProject({ type: 'bearer' }), input({ credential: 'tok123' }))
    expect(req.headers.get('authorization')).toBe('Bearer tok123')
  })

  it('auth basic : user:password encodé en base64', () => {
    const req = buildRelayRequest(makeProject({ type: 'basic' }), input({ credential: 'ash:pikä' }))
    expect(req.headers.get('authorization')).toBe(`Basic ${Buffer.from('ash:pikä', 'utf8').toString('base64')}`)
  })

  it('auth apiKey en en-tête', () => {
    const req = buildRelayRequest(makeProject({ type: 'apiKey', in: 'header', name: 'X-Api-Key' }), input({ credential: 'k' }))
    expect(req.headers.get('x-api-key')).toBe('k')
  })

  it('auth apiKey en query : écrase une valeur venue du client', () => {
    const project = makeProject({ type: 'apiKey', in: 'query', name: 'limit' })
    const req = buildRelayRequest(project, input({ query: { limit: 'client' }, credential: 'k' }))
    expect(req.url.searchParams.getAll('limit')).toEqual(['k'])
  })

  it('sans identifiant, aucune en-tête d’auth', () => {
    const req = buildRelayRequest(makeProject({ type: 'bearer' }), input({}))
    expect(req.headers.get('authorization')).toBeNull()
  })

  it('refuse un identifiant avec retour à la ligne sans le recopier dans le message', () => {
    try {
      buildRelayRequest(makeProject({ type: 'bearer' }), input({ credential: 'abc\r\nX-Evil: 1' }))
      expect.unreachable()
    } catch (err) {
      expect(err).toBeInstanceOf(RelayRequestError)
      expect((err as Error).message).not.toContain('abc')
    }
  })

  it.each([['Host'], ['Cookie'], ['Content-Length'], ['Transfer-Encoding'], ['Connection']])(
    'refuse une clé d’API dans l’en-tête réservé %s',
    (name) => {
      const project = makeProject({ type: 'apiKey', in: 'header', name })
      expect(() => buildRelayRequest(project, input({ credential: 'k' }))).toThrow(RelayRequestError)
    },
  )
})
