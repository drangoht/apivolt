import { createServer, type IncomingHttpHeaders, type Server } from 'node:http'
import type { AddressInfo, Socket } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildRelayRequest, type RelayRequest } from '../../src/server/relay/build-request.js'
import { Agent } from 'undici'
import {
  fetchGuarded,
  relayFetch,
  RELAY_MAX_BYTES,
  RELAY_TIMEOUT_MS,
  type FetchGuardedOptions,
} from '../../src/server/relay/fetch.js'
import type { Project } from '../../src/server/projects/store.js'
import type { GuardLookup } from '../../src/server/security/ip-guard.js'
import type { OpenApiDoc } from '../../src/shared/operations.js'

const SIX_MB = 6 * 1024 * 1024
let server: Server
let port: number
let base: string
let lastHeaders: IncomingHttpHeaders = {}
const sockets = new Set<Socket>()

beforeAll(async () => {
  server = createServer((req, res) => {
    lastHeaders = req.headers
    const path = (req.url ?? '/').split('?')[0]
    switch (path) {
      case '/json':
        res.setHeader('set-cookie', 'session=secret-cookie; HttpOnly')
        res.setHeader('content-type', 'application/json; charset=utf-8')
        res.end(JSON.stringify({ name: 'pikachu', id: 25 }))
        return
      case '/problem':
        res.setHeader('content-type', 'application/problem+json')
        res.statusCode = 404
        res.end('{"title":"absent"}')
        return
      case '/bad-json':
        res.setHeader('content-type', 'application/json')
        res.end('{pas du json')
        return
      case '/text':
        res.setHeader('content-type', 'text/plain; charset=utf-8')
        res.end('bonjour é')
        return
      case '/big': {
        // Flux sans content-length : la limite doit être appliquée pendant la lecture.
        res.setHeader('content-type', 'text/plain')
        const chunk = Buffer.alloc(64 * 1024, 'a')
        let sent = 0
        const pump = (): void => {
          while (sent < SIX_MB) {
            sent += chunk.length
            if (!res.write(chunk)) {
              res.once('drain', pump)
              return
            }
          }
          res.end()
        }
        res.on('error', () => {})
        pump()
        return
      }
      case '/big-declared':
        res.setHeader('content-type', 'text/plain')
        res.setHeader('content-length', String(SIX_MB))
        res.on('error', () => {})
        res.end(Buffer.alloc(SIX_MB, 'a'))
        return
      case '/redirect':
        res.statusCode = 302
        res.setHeader('location', 'http://169.254.169.254/latest/meta-data/')
        res.setHeader('set-cookie', 'r=secret-cookie')
        res.end()
        return
      case '/slow':
        return // ne répond jamais
      case '/slow-body':
        res.setHeader('content-type', 'text/plain')
        res.write('début…')
        return // corps jamais terminé
      case '/echo': {
        let data = ''
        req.on('data', (c: Buffer) => (data += c.toString()))
        req.on('end', () => {
          res.setHeader('content-type', 'application/json')
          res.end(JSON.stringify({ method: req.method, url: req.url, headers: req.headers, body: data }))
        })
        return
      }
      default:
        res.statusCode = 404
        res.end('not found')
    }
  })
  server.on('connection', (s: Socket) => {
    sockets.add(s)
    s.on('close', () => sockets.delete(s))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  port = (server.address() as AddressInfo).port
  base = `http://127.0.0.1:${port}`
})

afterAll(async () => {
  for (const s of sockets) s.destroy()
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

const req = (path: string, extra: Partial<RelayRequest> = {}): RelayRequest => ({
  url: new URL(path, base),
  method: 'GET',
  headers: new Headers({ accept: 'application/json' }),
  ...extra,
})
const open = { blockPrivate: false }
const lookupTo127 = (calls: string[] = []): GuardLookup => async (hostname) => {
  calls.push(hostname)
  return [{ address: '127.0.0.1', family: 4 }]
}

describe('relayFetch', () => {
  it('valeurs par défaut : 15 s et 5 Mo', () => {
    expect(RELAY_TIMEOUT_MS).toBe(15_000)
    expect(RELAY_MAX_BYTES).toBe(5 * 1024 * 1024)
  })

  it('JSON parsé, set-cookie jamais renvoyé', async () => {
    const result = await relayFetch(req('/json'), open)
    expect(result).toEqual({
      status: 200,
      contentType: 'application/json; charset=utf-8',
      body: { name: 'pikachu', id: 25 },
      truncated: false,
    })
    expect(JSON.stringify(result)).not.toContain('secret-cookie')
  })

  it('JSON de type +json parsé, statut d’erreur transmis', async () => {
    const result = await relayFetch(req('/problem'), open)
    expect(result).toMatchObject({ status: 404, body: { title: 'absent' } })
  })

  it('JSON invalide : renvoyé en texte', async () => {
    expect(await relayFetch(req('/bad-json'), open)).toMatchObject({ status: 200, body: '{pas du json' })
  })

  it('réponse texte → body texte', async () => {
    expect(await relayFetch(req('/text'), open)).toMatchObject({ status: 200, body: 'bonjour é' })
  })

  it('réponse de 6 Mo en flux → TOO_LARGE', async () => {
    expect(await relayFetch(req('/big'), open)).toMatchObject({ error: 'TOO_LARGE' })
  })

  it('content-length de 6 Mo → TOO_LARGE', async () => {
    expect(await relayFetch(req('/big-declared'), open)).toMatchObject({ error: 'TOO_LARGE' })
  })

  it('302 renvoyé tel quel, jamais suivi, location en donnée', async () => {
    const result = await relayFetch(req('/redirect'), open)
    expect(result).toMatchObject({ status: 302, location: 'http://169.254.169.254/latest/meta-data/' })
    expect(JSON.stringify(result)).not.toContain('secret-cookie')
  })

  it('délai dépassé (en-têtes) → TIMEOUT', async () => {
    expect(await relayFetch(req('/slow'), { ...open, timeoutMs: 50 })).toMatchObject({ error: 'TIMEOUT' })
  })

  it('délai dépassé (corps) → TIMEOUT', async () => {
    expect(await relayFetch(req('/slow-body'), { ...open, timeoutMs: 50 })).toMatchObject({ error: 'TIMEOUT' })
  })

  it('blockPrivate: true → FORBIDDEN_HOST pour 127.0.0.1', async () => {
    expect(await relayFetch(req('/json'), { blockPrivate: true })).toMatchObject({ error: 'FORBIDDEN_HOST' })
  })

  it('nom DNS résolu vers 127.0.0.1 (lookup simulé) → FORBIDDEN_HOST', async () => {
    const r = req('/json', { url: new URL(`http://rebind.test:${port}/json`) })
    expect(await relayFetch(r, { blockPrivate: true, lookup: lookupTo127() })).toMatchObject({
      error: 'FORBIDDEN_HOST',
    })
  })

  it('hôte hors allowHosts → FORBIDDEN_HOST avant toute résolution ou connexion', async () => {
    const calls: string[] = []
    const r = req('/json', { url: new URL(`http://other.test:${port}/json`) })
    const result = await relayFetch(r, { blockPrivate: false, allowHosts: ['api.test'], lookup: lookupTo127(calls) })
    expect(result).toMatchObject({ error: 'FORBIDDEN_HOST' })
    expect(calls).toEqual([])
  })

  it('allowHosts compare le nom exact, sans casse', async () => {
    const r = req('/json', { url: new URL(`http://API.test:${port}/json`) })
    const result = await relayFetch(r, { blockPrivate: false, allowHosts: ['Api.Test'], lookup: lookupTo127() })
    expect(result).toMatchObject({ status: 200 })
    const sub = req('/json', { url: new URL(`http://evil.api.test:${port}/json`) })
    expect(await relayFetch(sub, { blockPrivate: false, allowHosts: ['api.test'] })).toMatchObject({
      error: 'FORBIDDEN_HOST',
    })
  })

  it('port fermé → NETWORK', async () => {
    const tmp = createServer()
    await new Promise<void>((resolve) => tmp.listen(0, '127.0.0.1', resolve))
    const closedPort = (tmp.address() as AddressInfo).port
    await new Promise<void>((resolve) => tmp.close(() => resolve()))
    const r = req('/json', { url: new URL(`http://127.0.0.1:${closedPort}/json`) })
    expect(await relayFetch(r, open)).toMatchObject({ error: 'NETWORK' })
  })

  it('bout en bout avec buildRelayRequest : seuls les en-têtes construits partent, ni cookie ni en-tête client', async () => {
    const spec = {
      openapi: '3.0.0',
      info: { title: 't', version: '1' },
      paths: {
        '/echo': {
          post: {
            parameters: [{ name: 'q', in: 'query' }],
            requestBody: { content: { 'application/json': { schema: { type: 'object' } } } },
            responses: { '200': { description: 'ok' } },
          },
        },
      },
    } as unknown as OpenApiDoc
    const project: Project = {
      id: 'p',
      spec,
      config: { version: 1, name: 'P', api: { baseUrl: base }, auth: { type: 'bearer' }, navigation: [], pages: [] },
    }
    const built = buildRelayRequest(project, {
      projectId: 'p',
      operation: 'POST /echo',
      query: { q: 'x' },
      body: { a: 1 },
      credential: 'tok',
    })
    const result = await relayFetch(built, open)
    expect(result).toMatchObject({ status: 200, body: { method: 'POST', url: '/echo?q=x', body: '{"a":1}' } })
    expect(lastHeaders.authorization).toBe('Bearer tok')
    expect(lastHeaders['content-type']).toBe('application/json')
    expect(lastHeaders.cookie).toBeUndefined()
  })
})

describe('fetchGuarded', () => {
  const opts = { blockPrivate: false, timeoutMs: 1000, maxBytes: 1024 }

  it('renvoie le texte brut', async () => {
    expect(await fetchGuarded(new URL('/text', base), opts)).toEqual({
      status: 200,
      contentType: 'text/plain; charset=utf-8',
      text: 'bonjour é',
    })
  })

  it('applique maxBytes', async () => {
    expect(await fetchGuarded(new URL('/big', base), opts)).toMatchObject({ error: 'TOO_LARGE' })
  })

  it.each([['file:///etc/passwd'], ['data:text/plain,hello'], [`http://user:pw@127.0.0.1/`]])(
    'refuse %s',
    async (url) => {
      expect(await fetchGuarded(new URL(url), opts)).toMatchObject({ error: 'FORBIDDEN_HOST' })
    },
  )

  it('blockPrivate: true → FORBIDDEN_HOST', async () => {
    expect(await fetchGuarded(new URL('/text', base), { ...opts, blockPrivate: true })).toMatchObject({
      error: 'FORBIDDEN_HOST',
    })
  })

  it('un agent arbitraire fourni par l’appelant ne contourne pas la garde', async () => {
    const rogue = new Agent()
    try {
      // Option retirée du type : on force le passage pour vérifier qu'elle est ignorée à l'exécution.
      const sneaky = { ...opts, blockPrivate: true, dispatcher: rogue } as unknown as FetchGuardedOptions
      expect(await fetchGuarded(new URL('/text', base), sneaky)).toMatchObject({ error: 'FORBIDDEN_HOST' })
    } finally {
      await rogue.destroy()
    }
  })
})
