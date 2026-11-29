import { cp, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, type AppDeps } from '../../src/server/app.js'
import { defaultDemoDir, loadDemo, type DemoData } from '../../src/server/demo/demo-mode.js'
import { loadOptions, OptionsError, type ServerOptions } from '../../src/server/options.js'
import { relayFetch } from '../../src/server/relay/fetch.js'
import { ipKey, rateLimit } from '../../src/server/security/rate-limit.js'
import { checkConfigConsistency } from '../../src/shared/config-checks.js'
import { parseConfig, type ApivoltConfig } from '../../src/shared/config-schema.js'
import type { OpenApiDoc } from '../../src/shared/operations.js'
import type { RelayResult } from '../../src/shared/relay.js'
import { Hono } from 'hono'

const DEMO_DIR = path.join(import.meta.dirname, '../../demo/projects')
const PUBLIC_HOST = 'demo.apivolt.example'

async function readJson(file: string): Promise<unknown> {
  return JSON.parse(await readFile(file, 'utf8'))
}

describe('projets de démo embarqués', async () => {
  const ids = (await readdir(DEMO_DIR, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name)

  it('PokeAPI et The Cat API (Giphy et Trefle exigent une clé sur toutes leurs routes)', () => {
    expect(ids.sort()).toEqual(['catapi', 'pokeapi'])
  })

  for (const id of ids) {
    describe(id, () => {
      it('apivolt.json valide et cohérent avec openapi.json', async () => {
        const spec = (await readJson(path.join(DEMO_DIR, id, 'openapi.json'))) as OpenApiDoc
        const parsed = parseConfig(await readJson(path.join(DEMO_DIR, id, 'apivolt.json')))
        expect(parsed.ok ? [] : parsed.errors).toEqual([])
        if (!parsed.ok) return
        expect(checkConfigConsistency(parsed.config, spec)).toEqual([])
        expect(new URL(parsed.config.api.baseUrl).protocol).toBe('https:')
      })

      it('3 à 5 retouches valides, cohérentes, sans changer api ni auth, toutes différentes de la base', async () => {
        const spec = (await readJson(path.join(DEMO_DIR, id, 'openapi.json'))) as OpenApiDoc
        const base = (await readJson(path.join(DEMO_DIR, id, 'apivolt.json'))) as ApivoltConfig
        const retouches = (await readJson(path.join(DEMO_DIR, id, 'retouches.json'))) as {
          id: string
          instruction: string
          page: string
          config: unknown
        }[]
        expect(retouches.length).toBeGreaterThanOrEqual(3)
        expect(retouches.length).toBeLessThanOrEqual(5)
        expect(new Set(retouches.map((r) => r.id)).size).toBe(retouches.length)
        for (const r of retouches) {
          expect(Object.keys(r).sort()).toEqual(['config', 'id', 'instruction', 'page'])
          expect(r.instruction.length).toBeGreaterThan(10)
          const parsed = parseConfig(r.config)
          expect(parsed.ok ? [] : parsed.errors, r.id).toEqual([])
          if (!parsed.ok) continue
          expect(checkConfigConsistency(parsed.config, spec), r.id).toEqual([])
          expect(parsed.config.api, r.id).toEqual(base.api)
          expect(parsed.config.auth, r.id).toEqual(base.auth)
          expect(parsed.config.pages.some((p) => p.id === r.page), r.id).toBe(true)
          expect(isDeepStrictEqual(parsed.config, base), r.id).toBe(false)
        }
      })
    })
  }
})

describe('loadDemo', () => {
  let tmp: string
  beforeEach(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), 'apivolt-demo-'))
  })
  afterEach(async () => {
    await rm(tmp, { recursive: true, force: true })
  })

  it('dossier embarqué : hôtes autorisés, retouches et opérations permises', async () => {
    const log = vi.fn()
    const demo = await loadDemo(DEMO_DIR, log)
    expect([...demo.allowHosts].sort()).toEqual(['api.thecatapi.com', 'pokeapi.co'])
    expect(demo.retouches.get('pokeapi')).toHaveLength(5)
    expect(demo.retouches.get('catapi')).toHaveLength(3)
    expect(demo.operations.get('catapi')).toEqual(new Set(['GET /images/search']))
    expect(demo.operations.get('pokeapi')?.has('GET /api/v2/pokemon/{id}/')).toBe(true)
    expect(log).not.toHaveBeenCalled()
  })

  it('dossier par défaut : demo/projects du paquet, quel que soit le dossier courant', () => {
    expect(path.resolve(defaultDemoDir())).toBe(path.resolve(DEMO_DIR))
  })

  it('écarte les retouches invalides avec une ligne de journal', async () => {
    await cp(path.join(DEMO_DIR, 'catapi'), path.join(tmp, 'catapi'), { recursive: true })
    const base = (await readJson(path.join(tmp, 'catapi', 'apivolt.json'))) as ApivoltConfig
    const good = { id: 'ok', instruction: 'Renomme la page', page: 'get-images-search', config: { ...base, name: 'Chats' } }
    const otherHost = { ...good, id: 'hote', config: { ...base, api: { baseUrl: 'https://evil.example' } } }
    const otherAuth = { ...good, id: 'auth', config: { ...base, auth: { type: 'bearer' } } }
    const badPage = { ...good, id: 'page', page: 'inexistante' }
    const badOp = { ...good, id: 'op', config: { ...base, pages: [{ ...base.pages[0], operation: 'GET /nulle-part' }] } }
    const notConfig = { ...good, id: 'schema', config: { version: 2 } }
    const extra = { ...good, id: 'extra', script: 'alert(1)' }
    await writeFile(
      path.join(tmp, 'catapi', 'retouches.json'),
      JSON.stringify([good, otherHost, otherAuth, badPage, badOp, notConfig, extra, { ...good }]),
    )
    const log = vi.fn()
    const demo = await loadDemo(tmp, log)
    expect(demo.retouches.get('catapi')?.map((r) => r.id)).toEqual(['ok'])
    // Une ligne par entrée écartée (6 invalides + le doublon d'identifiant), sans chemin absolu.
    expect(log).toHaveBeenCalledTimes(7)
    for (const [line] of log.mock.calls) {
      expect(String(line)).toMatch(/^\[apivolt\] démo : catapi/)
      expect(String(line)).not.toContain(tmp)
    }
    expect(demo.allowHosts).toEqual(['api.thecatapi.com'])
  })

  it('opérations permises : GET seulement (une page action POST de la démo n’ouvre pas le relais)', async () => {
    await cp(path.join(DEMO_DIR, 'catapi'), path.join(tmp, 'catapi'), { recursive: true })
    const base = (await readJson(path.join(tmp, 'catapi', 'apivolt.json'))) as ApivoltConfig
    const spec = (await readJson(path.join(tmp, 'catapi', 'openapi.json'))) as OpenApiDoc
    const post = Object.keys(spec.paths).find((p) => spec.paths[p]?.post)
    expect(post).toBeDefined()
    const action = { id: 'vote', type: 'action', operation: `POST ${post}`, label: 'Voter', confirm: false }
    await writeFile(path.join(tmp, 'catapi', 'apivolt.json'), JSON.stringify({ ...base, pages: [...base.pages, action] }))
    const demo = await loadDemo(tmp, vi.fn())
    expect(demo.operations.get('catapi')).toEqual(new Set(['GET /images/search']))
  })

  it('retouches.json absent : liste vide ; projet cassé : écarté (pas d’hôte autorisé)', async () => {
    await cp(path.join(DEMO_DIR, 'catapi'), path.join(tmp, 'catapi'), { recursive: true })
    await rm(path.join(tmp, 'catapi', 'retouches.json'))
    await cp(path.join(DEMO_DIR, 'pokeapi'), path.join(tmp, 'pokeapi'), { recursive: true })
    await writeFile(path.join(tmp, 'pokeapi', 'apivolt.json'), '{ cassé')
    const log = vi.fn()
    const demo = await loadDemo(tmp, log)
    expect(demo.retouches.get('catapi')).toEqual([])
    expect(demo.retouches.has('pokeapi')).toBe(false)
    expect(demo.allowHosts).toEqual(['api.thecatapi.com'])
    expect(log).toHaveBeenCalledTimes(1)
    expect(String(log.mock.calls[0]![0])).not.toContain(tmp)
  })
})

describe('application en mode démo', () => {
  let demo: DemoData
  let fakeRelay: ReturnType<typeof vi.fn<NonNullable<AppDeps['relayFetch']>>>

  beforeEach(async () => {
    demo = await loadDemo(DEMO_DIR, () => {})
    fakeRelay = vi.fn<NonNullable<AppDeps['relayFetch']>>(
      async (): Promise<RelayResult> => ({ status: 200, contentType: 'application/json', body: { ok: 1 }, truncated: false }),
    )
  })

  function makeDemo(over: Partial<ServerOptions> = {}, deps: AppDeps = { relayFetch: fakeRelay }) {
    const options: ServerOptions = {
      mode: 'demo',
      projectsDir: DEMO_DIR,
      host: '127.0.0.1',
      port: 4320,
      publicHost: PUBLIC_HOST,
      demo,
      ...over,
    }
    return createApp(options, deps)
  }

  function call(app: Hono, method: string, url: string, init: { body?: unknown; headers?: Record<string, string> } = {}) {
    const headers: Record<string, string> = { host: PUBLIC_HOST, ...init.headers }
    let body: string | undefined
    if (init.body !== undefined) {
      body = JSON.stringify(init.body)
      headers['content-type'] = 'application/json'
    }
    return app.request(`http://${PUBLIC_HOST}${url}`, { method, headers, body })
  }

  it('liste les projets embarqués sans jeton', async () => {
    const res = await call(makeDemo(), 'GET', '/api/projects')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual([
      { id: 'catapi', name: 'The Cat API' },
      { id: 'pokeapi', name: 'PokeAPI' },
    ])
  })

  it('écritures refusées (403 { error }) avant toute lecture du corps', async () => {
    const app = makeDemo()
    const config = await readJson(path.join(DEMO_DIR, 'pokeapi', 'apivolt.json'))
    const cases: [string, string, unknown][] = [
      ['PUT', '/api/projects/pokeapi/config', config],
      ['POST', '/api/projects', { name: 'x', spec: 'openapi: 3.0.0' }],
      ['POST', '/api/projects/pokeapi/restore', { version: '2026-01-01T00-00-00.000Z.json' }],
      ['PUT', '/api/projects/pokeapi/config', 'pas du json'],
    ]
    for (const [method, url, body] of cases) {
      const res = await call(app, method, url, { body })
      expect(res.status, `${method} ${url}`).toBe(403)
      expect(await res.json()).toEqual({ error: expect.any(String) })
    }
  })

  it('routes LLM, crawl et import par URL absentes (404)', async () => {
    const app = makeDemo()
    expect((await call(app, 'POST', '/api/projects/pokeapi/retouch', { body: { instruction: 'x' } })).status).toBe(404)
    expect((await call(app, 'POST', '/api/projects/from-docs', { body: { url: 'https://x.example', name: 'x' } })).status).toBe(404)
    expect((await call(app, 'POST', '/api/projects/from-url', { body: { url: 'https://x.example/openapi.json' } })).status).toBe(404)
  })

  it('GET /api/projects/:id/retouches renvoie les retouches préparées', async () => {
    const app = makeDemo()
    const res = await call(app, 'GET', '/api/projects/pokeapi/retouches')
    expect(res.status).toBe(200)
    const list = (await res.json()) as { id: string; instruction: string; page: string; config: ApivoltConfig }[]
    expect(list).toHaveLength(5)
    expect(list[0]).toEqual({ id: expect.any(String), instruction: expect.any(String), page: expect.any(String), config: expect.any(Object) })
    expect((await call(app, 'GET', '/api/projects/inconnu/retouches')).status).toBe(404)
    expect((await call(app, 'GET', '/api/projects/__proto__/retouches')).status).toBe(404)
  })

  it('relais : liste blanche des hôtes et adresses privées refusées', async () => {
    const res = await call(makeDemo(), 'POST', '/api/relay', {
      body: { projectId: 'pokeapi', operation: 'GET /api/v2/pokemon/{id}/', pathParams: { id: 'pikachu' } },
    })
    expect(res.status).toBe(200)
    const opts = fakeRelay.mock.calls[0]![1]
    expect(opts.blockPrivate).toBe(true)
    expect([...(opts.allowHosts ?? [])].sort()).toEqual(['api.thecatapi.com', 'pokeapi.co'])
  })

  it('relais vers un hôte hors liste → FORBIDDEN_HOST (vrai relayFetch, aucune connexion)', async () => {
    const app = makeDemo({ demo: { ...demo, allowHosts: ['pokeapi.co'] } }, { relayFetch })
    const res = await call(app, 'POST', '/api/relay', {
      body: { projectId: 'catapi', operation: 'GET /images/search', query: { limit: '3' } },
    })
    expect(res.status).toBe(403)
    expect(await res.json()).toMatchObject({ error: 'FORBIDDEN_HOST' })
  })

  it('relais : opération de la spec absente de la démo → 403 sans appel', async () => {
    const res = await call(makeDemo(), 'POST', '/api/relay', {
      body: { projectId: 'catapi', operation: 'DELETE /images/{image_id}', pathParams: { image_id: 'x' } },
    })
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: expect.any(String) })
    expect(fakeRelay).not.toHaveBeenCalled()
  })

  it('relais : opération non GET refusée même si elle figure dans la démo (403 sans appel)', async () => {
    const operations = new Map([['catapi', new Set(['GET /images/search', 'DELETE /images/{image_id}'])]])
    const res = await call(makeDemo({ demo: { ...demo, operations } }), 'POST', '/api/relay', {
      body: { projectId: 'catapi', operation: 'DELETE /images/{image_id}', pathParams: { image_id: 'x' } },
    })
    expect(res.status).toBe(403)
    expect(fakeRelay).not.toHaveBeenCalled()
  })

  it('Host doit valoir APIVOLT_PUBLIC_HOST (sans casse), sinon 421', async () => {
    const app = makeDemo()
    expect((await call(app, 'GET', '/api/health', { headers: { host: 'DEMO.Apivolt.Example' } })).status).toBe(200)
    expect((await call(app, 'GET', '/api/health', { headers: { host: 'evil.example' } })).status).toBe(421)
    expect((await call(app, 'GET', '/api/health', { headers: { host: `${PUBLIC_HOST}:8080` } })).status).toBe(421)
    expect((await call(app, 'GET', '/', { headers: { host: 'evil.example' } })).status).toBe(421)

    const withPort = makeDemo({ publicHost: '127.0.0.1:4320' })
    expect((await call(withPort, 'GET', '/api/health', { headers: { host: '127.0.0.1:4320' } })).status).toBe(200)
    expect((await call(withPort, 'GET', '/api/health', { headers: { host: '127.0.0.1' } })).status).toBe(421)
  })

  it('en-têtes de sécurité', async () => {
    const res = await call(makeDemo(), 'GET', '/api/health')
    const csp = res.headers.get('content-security-policy') ?? ''
    for (const directive of [
      "default-src 'self'",
      "img-src 'self' https: data:",
      "connect-src 'self'",
      "frame-ancestors 'none'",
      "object-src 'none'",
      "base-uri 'none'",
    ]) {
      expect(csp).toContain(directive)
    }
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(res.headers.get('referrer-policy')).toBe('no-referrer')
  })

  it('61ᵉ requête de la minute → 429 avec Retry-After ; X-Real-IP pris en compte seulement derrière le proxy', async () => {
    const app = makeDemo({ trustProxy: true })
    const ip = { 'x-real-ip': '203.0.113.7' }
    for (let i = 0; i < 60; i++) expect((await call(app, 'GET', '/api/health', { headers: ip })).status).toBe(200)
    const limited = await call(app, 'GET', '/api/projects', { headers: ip })
    expect(limited.status).toBe(429)
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0)
    expect(await limited.json()).toEqual({ error: expect.any(String) })
    expect((await call(app, 'GET', '/api/health', { headers: { 'x-real-ip': '203.0.113.8' } })).status).toBe(200)

    // Sans APIVOLT_TRUST_PROXY, X-Real-IP est ignoré : changer d'en-tête ne contourne pas la limite.
    const direct = makeDemo()
    for (let i = 0; i < 60; i++) {
      expect((await call(direct, 'GET', '/api/health', { headers: { 'x-real-ip': `198.51.100.${i}` } })).status).toBe(200)
    }
    expect((await call(direct, 'GET', '/api/health', { headers: { 'x-real-ip': '198.51.100.250' } })).status).toBe(429)
  })

  it('aucun chemin absolu dans les réponses (projet cassé)', async () => {
    const tmp = await mkdtemp(path.join(os.tmpdir(), 'apivolt-demo-'))
    try {
      await cp(path.join(DEMO_DIR, 'catapi'), path.join(tmp, 'catapi'), { recursive: true })
      await writeFile(path.join(tmp, 'catapi', 'apivolt.json'), '{ cassé')
      const app = makeDemo({ projectsDir: tmp, demo: await loadDemo(tmp, () => {}) })
      for (const url of ['/api/projects', '/api/projects/catapi', '/api/projects/catapi/retouches']) {
        const text = await (await call(app, 'GET', url)).text()
        expect(text).not.toContain(tmp)
        expect(text).not.toContain(tmp.replaceAll('\\', '/'))
        expect(text).not.toContain(process.cwd())
      }
    } finally {
      await rm(tmp, { recursive: true, force: true })
    }
  })

  const relayBody = { projectId: 'catapi', operation: 'GET /images/search' }

  it('relais : 8 appels simultanés au plus, le 9ᵉ → 503 immédiat avec Retry-After: 5', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    const slowRelay = vi.fn<NonNullable<AppDeps['relayFetch']>>(async (): Promise<RelayResult> => {
      await gate
      return { status: 200, contentType: 'application/json', body: [], truncated: false }
    })
    const app = makeDemo({ trustProxy: true }, { relayFetch: slowRelay })
    // IP différentes : seule la limite globale de simultanéité joue.
    const pending = Array.from({ length: 8 }, (_, i) =>
      call(app, 'POST', '/api/relay', { body: relayBody, headers: { 'x-real-ip': `192.0.2.${i + 1}` } }),
    )
    await vi.waitFor(() => expect(slowRelay).toHaveBeenCalledTimes(8))
    const ninth = await call(app, 'POST', '/api/relay', { body: relayBody, headers: { 'x-real-ip': '192.0.2.99' } })
    expect(ninth.status).toBe(503)
    expect(ninth.headers.get('retry-after')).toBe('5')
    expect(await ninth.json()).toEqual({ error: expect.any(String) })
    expect(slowRelay).toHaveBeenCalledTimes(8)
    // Les autres routes ne sont pas concernées.
    expect((await call(app, 'GET', '/api/health', { headers: { 'x-real-ip': '192.0.2.99' } })).status).toBe(200)
    release()
    for (const res of await Promise.all(pending)) expect(res.status).toBe(200)
    // Places libérées (y compris en cas d'erreur) : un nouvel appel passe.
    expect((await call(app, 'POST', '/api/relay', { body: relayBody, headers: { 'x-real-ip': '192.0.2.99' } })).status).toBe(200)
  })

  it('relais : 20 appels par minute et par IP, le 21ᵉ → 429, les autres routes /api passent encore', async () => {
    const app = makeDemo()
    for (let i = 0; i < 20; i++) expect((await call(app, 'POST', '/api/relay', { body: relayBody })).status).toBe(200)
    const limited = await call(app, 'POST', '/api/relay', { body: relayBody })
    expect(limited.status).toBe(429)
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0)
    expect((await call(app, 'GET', '/api/projects')).status).toBe(200)
    expect((await call(app, 'GET', '/api/health')).status).toBe(200)
  })

  it('relais : réponse de 2 Mo → TOO_LARGE (plafond 1 Mo en démo)', async () => {
    const big = 'x'.repeat(2 * 1024 * 1024)
    const server = http.createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' })
      res.end(big)
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const { port } = server.address() as AddressInfo
    try {
      // Vrai relayFetch avec les options données par l'app ; seule la destination est redirigée vers le serveur local
      // (la garde des adresses privées est levée pour ce test, sans toucher au plafond d'octets).
      const toLocal: NonNullable<AppDeps['relayFetch']> = (req, opts) => {
        expect(opts.maxBytes).toBe(1024 * 1024)
        return relayFetch({ ...req, url: new URL(`http://127.0.0.1:${port}/`) }, { ...opts, blockPrivate: false, allowHosts: undefined })
      }
      const res = await call(makeDemo({}, { relayFetch: toLocal }), 'POST', '/api/relay', { body: relayBody })
      expect(res.status).toBe(502)
      expect(await res.json()).toMatchObject({ error: 'TOO_LARGE' })
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })

  it('limite par IP : une IPv6 compte par préfixe /64, une IPv4 mappée comme l’IPv4', async () => {
    const app = makeDemo({ trustProxy: true })
    for (let i = 0; i < 60; i++) {
      // Adresses différentes du même /64 : un seul compteur.
      const ip = `2001:db8:1:2::${(i + 1).toString(16)}`
      expect((await call(app, 'GET', '/api/health', { headers: { 'x-real-ip': ip } })).status).toBe(200)
    }
    expect((await call(app, 'GET', '/api/health', { headers: { 'x-real-ip': '2001:db8:1:2:ffff::9' } })).status).toBe(429)
    expect((await call(app, 'GET', '/api/health', { headers: { 'x-real-ip': '2001:db8:1:3::1' } })).status).toBe(200)

    for (let i = 0; i < 30; i++) await call(app, 'GET', '/api/health', { headers: { 'x-real-ip': '203.0.113.50' } })
    for (let i = 0; i < 30; i++) await call(app, 'GET', '/api/health', { headers: { 'x-real-ip': '::ffff:203.0.113.50' } })
    expect((await call(app, 'GET', '/api/health', { headers: { 'x-real-ip': '203.0.113.50' } })).status).toBe(429)
  })

  it('refuse de démarrer sans hôte public ou sans données de démo', () => {
    expect(() => makeDemo({ publicHost: undefined })).toThrow()
    expect(() => makeDemo({ demo: undefined })).toThrow()
  })

  it('mode local : pas de route retouches (404)', async () => {
    const token = 'jeton-demo-0123456789abcdefghijklmn'
    const app = createApp({ mode: 'local', projectsDir: DEMO_DIR, host: '127.0.0.1', port: 4317, token })
    const res = await app.request('http://127.0.0.1:4317/api/projects/pokeapi/retouches', {
      headers: { host: '127.0.0.1:4317', cookie: `apivolt_token=${token}` },
    })
    expect(res.status).toBe(404)
  })
})

describe('rateLimit', () => {
  function appWith(opts: Parameters<typeof rateLimit>[0]) {
    const app = new Hono()
    app.use('*', rateLimit(opts))
    app.get('*', (c) => c.text('ok'))
    return app
  }
  const hit = (app: Hono, key: string) => app.request('http://x/', { headers: { 'x-key': key } })

  it('fenêtre fixe : bloque au-delà de max, se réinitialise après windowMs', async () => {
    let now = 1_000_000
    const app = appWith({ windowMs: 60_000, max: 2, keyOf: (c) => c.req.header('x-key') ?? '', now: () => now })
    expect((await hit(app, 'a')).status).toBe(200)
    expect((await hit(app, 'a')).status).toBe(200)
    const blocked = await hit(app, 'a')
    expect(blocked.status).toBe(429)
    expect(blocked.headers.get('retry-after')).toBe('60')
    now += 30_000
    expect((await hit(app, 'a')).headers.get('retry-after')).toBe('30')
    now += 30_000
    expect((await hit(app, 'a')).status).toBe(200)
  })

  it('mémoire bornée : jamais plus de maxKeys clés', async () => {
    const now = 0
    const limiter = rateLimit({ windowMs: 60_000, max: 5, maxKeys: 3, keyOf: (c) => c.req.header('x-key') ?? '', now: () => now })
    const app = new Hono()
    app.use('*', limiter)
    app.get('*', (c) => c.text('ok'))
    for (let i = 0; i < 50; i++) expect((await hit(app, `k${i}`)).status).toBe(200)
    expect(limiter.size()).toBeLessThanOrEqual(3)
  })

  it('purge les entrées expirées', async () => {
    let now = 0
    const limiter = rateLimit({ windowMs: 1_000, max: 5, keyOf: (c) => c.req.header('x-key') ?? '', now: () => now })
    const app = new Hono()
    app.use('*', limiter)
    app.get('*', (c) => c.text('ok'))
    for (let i = 0; i < 10; i++) await hit(app, `k${i}`)
    expect(limiter.size()).toBe(10)
    now = 5_000
    await hit(app, 'nouveau')
    expect(limiter.size()).toBe(1)
  })
})

describe('rateLimit : table pleine et clés IP', () => {
  const hit = (app: Hono, key: string) => app.request('http://x/', { headers: { 'x-key': key } })

  it('table pleine d’entrées vivantes : nouvelle clé acceptée, plus ancienne évincée, une seule purge par fenêtre', async () => {
    let now = 0
    const limiter = rateLimit({ windowMs: 60_000, max: 5, maxKeys: 3, keyOf: (c) => c.req.header('x-key') ?? '', now: () => now })
    const app = new Hono()
    app.use('*', limiter)
    app.get('*', (c) => c.text('ok'))
    for (const k of ['a', 'b', 'c']) await hit(app, k)
    const sweepsBefore = limiter.sweeps()
    for (let i = 0; i < 20; i++) {
      now += 10
      expect((await hit(app, `n${i}`)).status).toBe(200)
      expect(limiter.size()).toBeLessThanOrEqual(3)
    }
    expect(limiter.sweeps()).toBe(sweepsBefore)
    now += 60_000
    await hit(app, 'apres')
    expect(limiter.sweeps()).toBe(sweepsBefore + 1)
  })

  it('ipKey : IPv6 → préfixe /64, IPv4 mappée → IPv4, IPv4 inchangée', () => {
    expect(ipKey('2001:db8:1:2::1')).toBe(ipKey('2001:DB8:1:2:ffff:ffff:ffff:ffff'))
    expect(ipKey('2001:db8:1:2::1')).not.toBe(ipKey('2001:db8:1:3::1'))
    expect(ipKey('::ffff:203.0.113.7')).toBe('203.0.113.7')
    expect(ipKey('203.0.113.7')).toBe('203.0.113.7')
    expect(ipKey('pas-une-ip')).toBe('pas-une-ip')
  })
})

describe('loadOptions en mode démo', () => {
  it('APIVOLT_PUBLIC_HOST obligatoire', () => {
    expect(() => loadOptions([], { APIVOLT_MODE: 'demo' })).toThrow(OptionsError)
    expect(() => loadOptions([], { APIVOLT_MODE: 'demo', APIVOLT_PUBLIC_HOST: '  ' })).toThrow(OptionsError)
  })

  it('dossier embarqué par défaut, APIVOLT_DEMO_DIR, APIVOLT_TRUST_PROXY', () => {
    const base = loadOptions([], { APIVOLT_MODE: 'demo', APIVOLT_PUBLIC_HOST: 'Demo.Example' })
    expect(base).toMatchObject({ mode: 'demo', publicHost: 'demo.example', trustProxy: false })
    expect(path.resolve(base.projectsDir)).toBe(path.resolve(DEMO_DIR))
    const custom = loadOptions([], {
      APIVOLT_MODE: 'demo',
      APIVOLT_PUBLIC_HOST: 'demo.example',
      APIVOLT_DEMO_DIR: '/srv/demo',
      APIVOLT_TRUST_PROXY: '1',
    })
    expect(custom).toMatchObject({ projectsDir: '/srv/demo', trustProxy: true })
  })

  it('le dossier en argument est refusé en mode démo', () => {
    expect(() => loadOptions(['mes-projets'], { APIVOLT_MODE: 'demo', APIVOLT_PUBLIC_HOST: 'd.example' })).toThrow(OptionsError)
  })
})
