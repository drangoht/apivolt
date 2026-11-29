import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'
import { localGuard, TOKEN_COOKIE } from '../../src/server/security/local-guard.js'

const TOKEN = 'jeton-de-test-0123456789abcdefghij'
const PORT = 4317
const HOST = `127.0.0.1:${PORT}`

function makeApp(opts: { inDocker?: boolean } = {}) {
  const app = new Hono()
  app.use('*', localGuard(TOKEN, { port: PORT, inDocker: opts.inDocker ?? false }))
  app.get('/api/health', (c) => c.json({ ok: true }))
  app.get('/api/data', (c) => c.json({ secret: 'données' }))
  app.post('/api/data', (c) => c.json({ saved: true }))
  app.get('/', (c) => c.html('<p>appli</p>'))
  return app
}

function call(
  app: Hono,
  path: string,
  init: { method?: string; host?: string; headers?: Record<string, string> } = {},
) {
  const host = init.host ?? HOST
  return app.request(`http://${host}${path}`, {
    method: init.method ?? 'GET',
    headers: { host, ...init.headers },
  })
}

const withCookie = (value = TOKEN) => ({ cookie: `${TOKEN_COOKIE}=${value}` })

describe('localGuard : jeton', () => {
  it('refuse une requête sans jeton (401)', async () => {
    const res = await call(makeApp(), '/api/data')
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: expect.any(String) })
  })

  it('refuse aussi la page HTML sans jeton', async () => {
    expect((await call(makeApp(), '/')).status).toBe(401)
  })

  it('bon jeton dans ?token= : pose le cookie puis redirige sans le paramètre', async () => {
    const res = await call(makeApp(), `/?token=${TOKEN}&page=pokemon`)
    expect(res.status).toBe(302)
    expect(res.headers.get('location')).toBe('/?page=pokemon')
    const cookie = res.headers.get('set-cookie') ?? ''
    expect(cookie).toContain(`${TOKEN_COOKIE}=${TOKEN}`)
    expect(cookie).toMatch(/HttpOnly/i)
    expect(cookie).toMatch(/SameSite=Strict/i)
    expect(cookie).toMatch(/Path=\//i)
    expect(res.headers.get('referrer-policy')).toBe('no-referrer')
    expect(res.headers.get('cache-control')).toContain('no-store')
  })

  it('redirige vers le chemin seul quand ?token= était le seul paramètre', async () => {
    const res = await call(makeApp(), `/projets/poke?token=${TOKEN}`)
    expect(res.status).toBe(302)
    expect(res.headers.get('location')).toBe('/projets/poke')
  })

  it('redirection toujours relative au site : //evil.com/?token= → Location: /evil.com/', async () => {
    const app = new Hono()
    app.use('*', localGuard(TOKEN, { port: PORT, inDocker: false }))
    const res = await app.request(new Request(`http://${HOST}//evil.com/?token=${TOKEN}`, { headers: { host: HOST } }))
    expect(res.status).toBe(302)
    expect(res.headers.get('location')).toBe('/evil.com/')
  })

  it('mauvais jeton dans ?token= : 401 et aucun cookie', async () => {
    const res = await call(makeApp(), '/?token=faux')
    expect(res.status).toBe(401)
    expect(res.headers.get('set-cookie')).toBeNull()
  })

  it('accepte le cookie valide', async () => {
    const res = await call(makeApp(), '/api/data', { headers: withCookie() })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ secret: 'données' })
  })

  it('refuse un cookie faux, de même longueur ou non', async () => {
    const sameLength = TOKEN.slice(0, -1) + (TOKEN.endsWith('j') ? 'k' : 'j')
    expect((await call(makeApp(), '/api/data', { headers: withCookie(sameLength) })).status).toBe(401)
    expect((await call(makeApp(), '/api/data', { headers: withCookie('court') })).status).toBe(401)
    expect((await call(makeApp(), '/api/data', { headers: withCookie('') })).status).toBe(401)
  })

  it("n'accepte pas ?token= sur une requête qui modifie (POST)", async () => {
    const res = await call(makeApp(), `/api/data?token=${TOKEN}`, { method: 'POST' })
    expect(res.status).toBe(401)
  })

  it('laisse /api/health ouvert sans jeton', async () => {
    expect((await call(makeApp(), '/api/health')).status).toBe(200)
  })
})

describe('localGuard : Host (DNS rebinding)', () => {
  it('refuse Host: evil.com (421), même avec un cookie valide', async () => {
    const res = await call(makeApp(), '/api/data', { host: 'evil.com', headers: withCookie() })
    expect(res.status).toBe(421)
  })

  it('refuse un Host sur un autre port ou sans port', async () => {
    expect((await call(makeApp(), '/api/data', { host: '127.0.0.1:9999', headers: withCookie() })).status).toBe(421)
    expect((await call(makeApp(), '/api/data', { host: '127.0.0.1', headers: withCookie() })).status).toBe(421)
    expect((await call(makeApp(), '/api/data', { host: 'localhost.evil.com:4317', headers: withCookie() })).status).toBe(
      421,
    )
  })

  it('applique le contrôle Host même à /api/health', async () => {
    expect((await call(makeApp(), '/api/health', { host: 'evil.com' })).status).toBe(421)
  })

  it('accepte localhost:<port> et 127.0.0.1:<port>', async () => {
    expect((await call(makeApp(), '/api/data', { host: `localhost:${PORT}`, headers: withCookie() })).status).toBe(200)
    expect((await call(makeApp(), '/api/data', { host: `LOCALHOST:${PORT}`, headers: withCookie() })).status).toBe(200)
  })

  it('sous Docker : localhost / 127.0.0.1 sur tout port, rien d’autre', async () => {
    const app = makeApp({ inDocker: true })
    expect((await call(app, '/api/data', { host: 'localhost:3000', headers: withCookie() })).status).toBe(200)
    expect((await call(app, '/api/data', { host: '127.0.0.1:8080', headers: withCookie() })).status).toBe(200)
    expect((await call(app, '/api/data', { host: 'evil.com:3000', headers: withCookie() })).status).toBe(421)
    // URL valide, en-tête Host malformé.
    expect((await call(app, '/api/data', { headers: { ...withCookie(), host: '127.0.0.1:abc' } })).status).toBe(421)
  })
})

describe('localGuard : Origin et Sec-Fetch-Site (pages malveillantes)', () => {
  it('refuse Origin: https://evil.com (403), même avec un cookie valide', async () => {
    const res = await call(makeApp(), '/api/data', {
      method: 'POST',
      headers: { ...withCookie(), origin: 'https://evil.com' },
    })
    expect(res.status).toBe(403)
  })

  it('refuse Origin: null et une Origin sur un autre port', async () => {
    for (const origin of ['null', `http://127.0.0.1:9999`, `https://127.0.0.1:${PORT}`]) {
      const res = await call(makeApp(), '/api/data', { method: 'POST', headers: { ...withCookie(), origin } })
      expect(res.status, origin).toBe(403)
    }
  })

  it('accepte Origin égale à http://<Host>', async () => {
    const res = await call(makeApp(), '/api/data', {
      method: 'POST',
      headers: { ...withCookie(), origin: `http://${HOST}` },
    })
    expect(res.status).toBe(200)
  })

  it('refuse aussi une Origin étrangère sur GET', async () => {
    const res = await call(makeApp(), '/api/data', { headers: { ...withCookie(), origin: 'https://evil.com' } })
    expect(res.status).toBe(403)
  })

  it('refuse Sec-Fetch-Site: cross-site, même avec ?token= valide', async () => {
    const a = await call(makeApp(), '/api/data', { headers: { ...withCookie(), 'sec-fetch-site': 'cross-site' } })
    expect(a.status).toBe(403)
    const b = await call(makeApp(), `/?token=${TOKEN}`, { headers: { 'sec-fetch-site': 'cross-site' } })
    expect(b.status).toBe(403)
    expect(b.headers.get('set-cookie')).toBeNull()
  })

  it('accepte Sec-Fetch-Site: same-origin et none', async () => {
    for (const site of ['same-origin', 'none']) {
      const res = await call(makeApp(), '/api/data', { headers: { ...withCookie(), 'sec-fetch-site': site } })
      expect(res.status, site).toBe(200)
    }
  })
})
