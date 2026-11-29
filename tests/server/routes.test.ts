import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, type AppDeps } from '../../src/server/app.js'
import { loadDemo } from '../../src/server/demo/demo-mode.js'
import type { ServerOptions } from '../../src/server/options.js'
import { TOKEN_COOKIE } from '../../src/server/security/local-guard.js'
import type { ApivoltConfig } from '../../src/shared/config-schema.js'
import type { RelayResult } from '../../src/shared/relay.js'

const TOKEN = 'jeton-routes-0123456789abcdefghijkl'
const PORT = 4317
const HOST = `127.0.0.1:${PORT}`
const pokeYaml = await readFile(path.join(import.meta.dirname, '../../openapi-samples/pokeapi.yml'), 'utf8')

let tmp: string
let fakeRelay: ReturnType<typeof vi.fn<NonNullable<AppDeps['relayFetch']>>>

beforeEach(async () => {
  tmp = await mkdtemp(path.join(os.tmpdir(), 'apivolt-routes-'))
  fakeRelay = vi.fn<NonNullable<AppDeps['relayFetch']>>(
    async (): Promise<RelayResult> => ({ status: 200, contentType: 'application/json', body: { ok: 1 }, truncated: false }),
  )
})
afterEach(async () => {
  await rm(tmp, { recursive: true, force: true })
})

function makeApp(mode: ServerOptions['mode'] = 'local') {
  const options: ServerOptions = { mode, projectsDir: tmp, host: '127.0.0.1', port: PORT, token: TOKEN }
  return createApp(options, { relayFetch: fakeRelay })
}

type Init = { body?: unknown; rawBody?: string; headers?: Record<string, string>; auth?: boolean }
function call(app: ReturnType<typeof makeApp>, method: string, url: string, init: Init = {}) {
  const headers: Record<string, string> = { host: HOST, ...init.headers }
  if (init.auth !== false) headers.cookie = `${TOKEN_COOKIE}=${TOKEN}`
  let body: string | undefined
  if (init.rawBody !== undefined) body = init.rawBody
  else if (init.body !== undefined) body = JSON.stringify(init.body)
  if (body !== undefined) headers['content-type'] ??= 'application/json'
  return app.request(`http://${HOST}${url}`, { method, headers, body })
}

async function createPoke(app: ReturnType<typeof makeApp>): Promise<string> {
  const res = await call(app, 'POST', '/api/projects', { body: { name: 'PokeAPI', spec: pokeYaml } })
  expect(res.status).toBe(201)
  const { id } = (await res.json()) as { id: string }
  return id
}

async function getConfig(app: ReturnType<typeof makeApp>, id: string): Promise<ApivoltConfig> {
  const res = await call(app, 'GET', `/api/projects/${id}`)
  expect(res.status).toBe(200)
  return ((await res.json()) as { config: ApivoltConfig }).config
}

function expectNoPath(text: string) {
  expect(text).not.toContain(tmp)
  expect(text).not.toContain(tmp.replaceAll('\\', '/'))
  expect(text).not.toContain(process.cwd())
  expect(text).not.toMatch(/\bat .*\(.*:\d+:\d+\)/) // pile d'appels
}

describe('routes /api/projects', () => {
  it('crée un projet depuis pokeapi.yml puis le relit', async () => {
    const app = makeApp()
    const id = await createPoke(app)
    expect(id).toBe('pokeapi')

    const list = await call(app, 'GET', '/api/projects')
    expect(list.status).toBe(200)
    expect(await list.json()).toEqual([{ id: 'pokeapi', name: 'PokeAPI' }])

    const res = await call(app, 'GET', `/api/projects/${id}`)
    expect(res.status).toBe(200)
    const project = (await res.json()) as { spec: { openapi: string }; config: ApivoltConfig }
    expect(project.spec.openapi).toMatch(/^3\./)
    expect(project.config.name).toBe('PokeAPI')
    expect(project.config.pages.length).toBeGreaterThan(0)
  })

  it('refuse une création au corps invalide ou à la spec illisible (400, sans chemin)', async () => {
    const app = makeApp()
    expect((await call(app, 'POST', '/api/projects', { body: { name: 'x' } })).status).toBe(400)
    expect((await call(app, 'POST', '/api/projects', { rawBody: '{pas du json' })).status).toBe(400)
    const res = await call(app, 'POST', '/api/projects', { body: { name: 'x', spec: 'title: pas une spec' } })
    expect(res.status).toBe(400)
    const text = await res.text()
    expect(JSON.parse(text)).toEqual({ error: expect.any(String) })
    expectNoPath(text)
  })

  it('refuse un corps de création de plus de 6 Mo (413)', async () => {
    const app = makeApp()
    const big = JSON.stringify({ name: 'gros', spec: 'x'.repeat(6 * 1024 * 1024 + 10) })
    expect((await call(app, 'POST', '/api/projects', { rawBody: big })).status).toBe(413)
  })

  it('404 pour un projet inconnu, 400 pour un identifiant invalide', async () => {
    const app = makeApp()
    expect((await call(app, 'GET', '/api/projects/inconnu')).status).toBe(404)
    expect((await call(app, 'GET', '/api/projects/Pas_Valide')).status).toBe(400)
  })

  it('liste un projet cassé avec un message générique, sans texte du système de fichiers', async () => {
    const app = makeApp()
    await createPoke(app)
    await mkdir(path.join(tmp, 'casse'))
    await writeFile(path.join(tmp, 'casse', 'openapi.json'), '{}')
    const res = await call(app, 'GET', '/api/projects')
    const text = await res.text()
    expectNoPath(text)
    const list = JSON.parse(text) as { id: string; error?: string }[]
    const broken = list.find((p) => p.id === 'casse')
    expect(broken?.error).toEqual(expect.any(String))
    expect(broken?.error).not.toContain('apivolt.json')
  })

  it('GET d’un projet cassé : { error } sans chemin absolu', async () => {
    const app = makeApp()
    await mkdir(path.join(tmp, 'casse'))
    await writeFile(path.join(tmp, 'casse', 'openapi.json'), '{}')
    await writeFile(path.join(tmp, 'casse', 'apivolt.json'), '{"version":1}')
    const res = await call(app, 'GET', '/api/projects/casse')
    expect(res.status).toBe(422)
    const text = await res.text()
    expectNoPath(text)
    expect(JSON.parse(text)).toEqual({ error: expect.stringContaining('invalide') })
  })
})

describe('PUT /api/projects/:id/config', () => {
  it('refuse une config incohérente avec la spec (400, messages)', async () => {
    const app = makeApp()
    const id = await createPoke(app)
    const config = await getConfig(app, id)
    const page = config.pages[0]!
    const bad = { ...config, pages: [{ ...page, operation: 'GET /absent' }, ...config.pages.slice(1)] }
    const res = await call(app, 'PUT', `/api/projects/${id}/config`, { body: bad })
    expect(res.status).toBe(400)
    const body = (await res.json()) as { error: string; details: string[] }
    expect(body.error).toContain('absente de la spec')
    expect(body.details.some((d) => d.includes('GET /absent'))).toBe(true)
  })

  it('refuse une config hors schéma (400, messages)', async () => {
    const app = makeApp()
    const id = await createPoke(app)
    const res = await call(app, 'PUT', `/api/projects/${id}/config`, { body: { version: 2 } })
    expect(res.status).toBe(400)
    const body = (await res.json()) as { error: string; details: string[] }
    expect(body.details.length).toBeGreaterThan(0)
  })

  it('refuse un changement de api.baseUrl sans X-Apivolt-Manual (400), l’accepte avec', async () => {
    const app = makeApp()
    const id = await createPoke(app)
    const config = await getConfig(app, id)
    const changed = { ...config, api: { ...config.api, baseUrl: 'https://evil.example.com' } }

    const refused = await call(app, 'PUT', `/api/projects/${id}/config`, { body: changed })
    expect(refused.status).toBe(400)
    expect(((await refused.json()) as { error: string }).error).toMatch(/manuelle/)
    expect((await getConfig(app, id)).api.baseUrl).toBe(config.api.baseUrl)

    const notOne = await call(app, 'PUT', `/api/projects/${id}/config`, {
      body: changed,
      headers: { 'x-apivolt-manual': 'true' },
    })
    expect(notOne.status).toBe(400)

    const ok = await call(app, 'PUT', `/api/projects/${id}/config`, {
      body: changed,
      headers: { 'x-apivolt-manual': '1' },
    })
    expect(ok.status).toBe(200)
    expect((await getConfig(app, id)).api.baseUrl).toBe('https://evil.example.com')
  })

  it('refuse un changement de auth sans X-Apivolt-Manual', async () => {
    const app = makeApp()
    const id = await createPoke(app)
    const config = await getConfig(app, id)
    const changed = { ...config, auth: { type: 'bearer' } }
    expect((await call(app, 'PUT', `/api/projects/${id}/config`, { body: changed })).status).toBe(400)
  })

  it('enregistre une retouche ordinaire, l’historise et permet de la restaurer', async () => {
    const app = makeApp()
    const id = await createPoke(app)
    const config = await getConfig(app, id)
    const res = await call(app, 'PUT', `/api/projects/${id}/config`, { body: { ...config, name: 'Pokédex' } })
    expect(res.status).toBe(200)
    expect((await getConfig(app, id)).name).toBe('Pokédex')

    const hist = await call(app, 'GET', `/api/projects/${id}/history`)
    expect(hist.status).toBe(200)
    const { versions } = (await hist.json()) as { versions: string[] }
    expect(versions).toHaveLength(1)

    const restored = await call(app, 'POST', `/api/projects/${id}/restore`, { body: { version: versions[0] } })
    expect(restored.status).toBe(200)
    expect((await getConfig(app, id)).name).toBe('PokeAPI')
  })

  it('PUT sur un projet inconnu : 404', async () => {
    const app = makeApp()
    const id = await createPoke(app)
    const config = await getConfig(app, id)
    expect((await call(app, 'PUT', '/api/projects/autre/config', { body: config })).status).toBe(404)
  })
})

describe('POST /api/projects/:id/restore', () => {
  it('refuse une version incohérente avec la spec (400) sans toucher la config', async () => {
    const app = makeApp()
    const id = await createPoke(app)
    const config = await getConfig(app, id)
    const bad = { ...config, pages: [{ ...config.pages[0]!, operation: 'GET /absent' }] }
    await writeFile(path.join(tmp, id, 'history', '2026-01-01T00-00-00.000Z.json'), JSON.stringify(bad))
    const res = await call(app, 'POST', `/api/projects/${id}/restore`, {
      body: { version: '2026-01-01T00-00-00.000Z.json' },
    })
    expect(res.status).toBe(400)
    expect(((await res.json()) as { error: string }).error).toContain('absente de la spec')
    expect((await getConfig(app, id)).pages.length).toBe(config.pages.length)
  })

  it('refuse une version qui change api.baseUrl sans X-Apivolt-Manual (400), l’accepte avec', async () => {
    const app = makeApp()
    const id = await createPoke(app)
    const config = await getConfig(app, id)
    const version = '2026-01-01T00-00-00.000Z.json'
    const other = { ...config, api: { ...config.api, baseUrl: 'https://evil.example.com' } }
    await writeFile(path.join(tmp, id, 'history', version), JSON.stringify(other))

    const refused = await call(app, 'POST', `/api/projects/${id}/restore`, { body: { version } })
    expect(refused.status).toBe(400)
    expect(((await refused.json()) as { error: string }).error).toMatch(/manuelle/)
    expect((await getConfig(app, id)).api.baseUrl).toBe(config.api.baseUrl)

    const ok = await call(app, 'POST', `/api/projects/${id}/restore`, {
      body: { version },
      headers: { 'x-apivolt-manual': '1' },
    })
    expect(ok.status).toBe(200)
    expect((await getConfig(app, id)).api.baseUrl).toBe('https://evil.example.com')
  })

  it('refuse une version qui change auth sans X-Apivolt-Manual', async () => {
    const app = makeApp()
    const id = await createPoke(app)
    const config = await getConfig(app, id)
    const version = '2026-01-01T00-00-00.000Z.json'
    await writeFile(path.join(tmp, id, 'history', version), JSON.stringify({ ...config, auth: { type: 'bearer' } }))
    expect((await call(app, 'POST', `/api/projects/${id}/restore`, { body: { version } })).status).toBe(400)
    expect((await getConfig(app, id)).auth).toEqual(config.auth)
  })

  it('apivolt.json courant cassé : restauration possible, mais seulement avec X-Apivolt-Manual', async () => {
    const app = makeApp()
    const id = await createPoke(app)
    const config = await getConfig(app, id)
    const version = '2026-01-01T00-00-00.000Z.json'
    await writeFile(path.join(tmp, id, 'history', version), JSON.stringify(config))
    await writeFile(path.join(tmp, id, 'apivolt.json'), '{"version":1}')
    expect((await call(app, 'POST', `/api/projects/${id}/restore`, { body: { version } })).status).toBe(400)
    const ok = await call(app, 'POST', `/api/projects/${id}/restore`, {
      body: { version },
      headers: { 'x-apivolt-manual': '1' },
    })
    expect(ok.status).toBe(200)
    expect((await getConfig(app, id)).name).toBe('PokeAPI')
  })

  it('refuse une version au nom invalide (400) ou absente (404)', async () => {
    const app = makeApp()
    const id = await createPoke(app)
    expect((await call(app, 'POST', `/api/projects/${id}/restore`, { body: { version: '../x' } })).status).toBe(400)
    expect(
      (await call(app, 'POST', `/api/projects/${id}/restore`, { body: { version: '2020-01-01T00-00-00.000Z.json' } }))
        .status,
    ).toBe(404)
  })
})

describe('POST /api/relay', () => {
  it('relaie une opération déclarée (blockPrivate: false en local)', async () => {
    const app = makeApp()
    const id = await createPoke(app)
    const res = await call(app, 'POST', '/api/relay', {
      body: { projectId: id, operation: 'GET /api/v2/pokemon/{id}/', pathParams: { id: '25' } },
    })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ status: 200, contentType: 'application/json', body: { ok: 1 }, truncated: false })
    expect(fakeRelay).toHaveBeenCalledTimes(1)
    const [req, opts] = fakeRelay.mock.calls[0]!
    expect(req.url.href).toBe('https://pokeapi.co/api/v2/pokemon/25/')
    expect(opts).toEqual({ blockPrivate: false })
  })

  it('renvoie une erreur du relais avec un statut adapté', async () => {
    const app = makeApp()
    const id = await createPoke(app)
    fakeRelay.mockResolvedValueOnce({ error: 'TIMEOUT', message: 'Délai dépassé (15000 ms)' })
    const res = await call(app, 'POST', '/api/relay', {
      body: { projectId: id, operation: 'GET /api/v2/pokemon/{id}/', pathParams: { id: '25' } },
    })
    expect(res.status).toBe(504)
    expect(await res.json()).toEqual({ error: 'TIMEOUT', message: 'Délai dépassé (15000 ms)' })
  })

  it('400 pour une entrée invalide ou une opération inconnue', async () => {
    const app = makeApp()
    const id = await createPoke(app)
    expect((await call(app, 'POST', '/api/relay', { body: { projectId: id, url: 'http://x' } })).status).toBe(400)
    const unknown = await call(app, 'POST', '/api/relay', { body: { projectId: id, operation: 'GET /absent' } })
    expect(unknown.status).toBe(400)
    expect(((await unknown.json()) as { error: string }).error).toContain('Opération inconnue')
    expect(fakeRelay).not.toHaveBeenCalled()
  })

  it('404 pour un projet inconnu', async () => {
    const app = makeApp()
    const res = await call(app, 'POST', '/api/relay', { body: { projectId: 'inconnu', operation: 'GET /x' } })
    expect(res.status).toBe(404)
  })

  it('413 au-delà de 1 Mo', async () => {
    const app = makeApp()
    const body = JSON.stringify({ projectId: 'p', operation: 'POST /x', body: 'x'.repeat(1024 * 1024 + 10) })
    expect((await call(app, 'POST', '/api/relay', { rawBody: body })).status).toBe(413)
  })
})

describe('application', () => {
  it('GET /api/mode', async () => {
    const res = await call(makeApp(), 'GET', '/api/mode')
    expect(await res.json()).toEqual({ mode: 'local' })
  })

  it('protège les routes par la garde locale', async () => {
    const app = makeApp()
    expect((await call(app, 'GET', '/api/projects', { auth: false })).status).toBe(401)
    expect((await call(app, 'GET', '/api/health', { auth: false })).status).toBe(200)
  })

  it('404 JSON pour une route /api inconnue', async () => {
    const res = await call(makeApp(), 'GET', '/api/nimporte')
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: expect.any(String) })
  })

  it('exige un jeton en mode local', () => {
    expect(() => createApp({ mode: 'local', projectsDir: tmp, host: '127.0.0.1', port: PORT })).toThrow()
  })

  it('mode démo : écritures refusées (403) et relais en blockPrivate', async () => {
    const local = makeApp()
    const id = await createPoke(local)
    const config = await getConfig(local, id)
    const demoData = await loadDemo(tmp, () => {})
    const demo = createApp(
      { mode: 'demo', projectsDir: tmp, host: '127.0.0.1', port: PORT, publicHost: HOST, demo: demoData },
      { relayFetch: fakeRelay },
    )
    expect((await call(demo, 'GET', '/api/mode')).status).toBe(200)
    expect((await call(demo, 'PUT', `/api/projects/${id}/config`, { body: config })).status).toBe(403)
    expect((await call(demo, 'POST', '/api/projects', { body: { name: 'x', spec: pokeYaml } })).status).toBe(403)
    await call(demo, 'POST', '/api/relay', {
      body: { projectId: id, operation: 'GET /api/v2/pokemon/{id}/', pathParams: { id: '1' } },
    })
    expect(fakeRelay.mock.calls[0]![1]).toEqual({ blockPrivate: true, allowHosts: ['pokeapi.co'], maxBytes: 1024 * 1024 })
  })
})

describe('POST /api/projects/from-url', () => {
  const petstore = JSON.stringify({
    openapi: '3.0.3',
    info: { title: 'Petstore', version: '1' },
    servers: [{ url: '/api/v3' }],
    paths: { '/pet/{petId}': { get: { parameters: [{ name: 'petId', in: 'path', required: true, schema: { type: 'integer' } }], responses: { '200': { description: 'ok' } } } } },
  })

  function makeUrlApp(specFetch: NonNullable<AppDeps['specFetch']>) {
    const options: ServerOptions = { mode: 'local', projectsDir: tmp, host: '127.0.0.1', port: PORT, token: TOKEN }
    return createApp(options, { relayFetch: fakeRelay, specFetch })
  }

  it('télécharge la spec, nomme le projet d’après son titre et résout le serveur relatif', async () => {
    const specFetch = vi.fn<NonNullable<AppDeps['specFetch']>>(async () => ({ status: 200, contentType: 'application/json', text: petstore }))
    const app = makeUrlApp(specFetch)
    const res = await call(app, 'POST', '/api/projects/from-url', { body: { url: 'https://petstore3.swagger.io/api/v3/openapi.json' } })
    expect(res.status).toBe(201)
    const { id } = (await res.json()) as { id: string }
    const config = await getConfig(app, id)
    expect(config.name).toBe('Petstore')
    expect(config.api.baseUrl).toBe('https://petstore3.swagger.io/api/v3')
    expect(specFetch.mock.calls[0]![0].href).toBe('https://petstore3.swagger.io/api/v3/openapi.json')
  })

  it('accepte du YAML et un nom choisi', async () => {
    const app = makeUrlApp(async () => ({ status: 200, contentType: 'text/plain', text: pokeYaml }))
    const res = await call(app, 'POST', '/api/projects/from-url', { body: { url: 'https://raw.example/pokeapi.yml', name: 'Pokés' } })
    expect(res.status).toBe(201)
    expect((await getConfig(app, ((await res.json()) as { id: string }).id)).name).toBe('Pokés')
  })

  it('contenu qui n’est pas une spec → 400, aucun projet créé', async () => {
    const app = makeUrlApp(async () => ({ status: 200, contentType: 'text/html', text: '<html><body>Pas une spec</body></html>' }))
    const res = await call(app, 'POST', '/api/projects/from-url', { body: { url: 'https://a.example/' } })
    expect(res.status).toBe(400)
    expect((await (await call(app, 'GET', '/api/projects')).json()) as unknown[]).toEqual([])
  })

  it('URL refusée avant tout téléchargement', async () => {
    const specFetch = vi.fn<NonNullable<AppDeps['specFetch']>>()
    const app = makeUrlApp(specFetch)
    const res = await call(app, 'POST', '/api/projects/from-url', { body: { url: 'file:///etc/passwd' } })
    expect(res.status).toBe(400)
    expect(specFetch).not.toHaveBeenCalled()
  })

  it('échec du téléchargement → statut et message clairs', async () => {
    const app = makeUrlApp(async () => ({ error: 'NETWORK', message: 'Erreur réseau (ECONNREFUSED)' }))
    const res = await call(app, 'POST', '/api/projects/from-url', { body: { url: 'http://localhost:9/openapi.json' } })
    expect(res.status).toBe(502)
    expect(((await res.json()) as { error: string }).error).toContain('ECONNREFUSED')
  })

  it('corps invalide ou sans jeton → refusé', async () => {
    const app = makeUrlApp(async () => ({ status: 200, contentType: '', text: petstore }))
    expect((await call(app, 'POST', '/api/projects/from-url', { body: { url: 'https://a.example', extra: 1 } })).status).toBe(400)
    expect((await call(app, 'POST', '/api/projects/from-url', { body: { url: 'https://a.example' }, auth: false })).status).toBe(401)
  })
})
