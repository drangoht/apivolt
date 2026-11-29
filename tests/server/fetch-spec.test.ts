import { describe, expect, it, vi } from 'vitest'
import type { FetchGuardedResult } from '../../src/server/relay/fetch.js'
import { downloadSpec, parseSpecUrl, SpecUrlError, type FetchSpecText } from '../../src/server/spec/fetch-spec.js'

const ok = (text: string): FetchGuardedResult => ({ status: 200, contentType: 'text/plain', text })
const redirect = (location: string, status = 302): FetchGuardedResult => ({ status, contentType: '', text: '', location })

function fake(responses: Record<string, FetchGuardedResult>) {
  return vi.fn<FetchSpecText>(async (url) => responses[url.href] ?? { status: 404, contentType: '', text: '' })
}

async function failure(promise: Promise<unknown>): Promise<SpecUrlError> {
  const err = await promise.then(
    () => undefined,
    (e: unknown) => e,
  )
  expect(err).toBeInstanceOf(SpecUrlError)
  return err as SpecUrlError
}

describe('parseSpecUrl', () => {
  it('accepte http(s) et retire le fragment', () => {
    expect(parseSpecUrl(' https://a.example/spec.yaml#x ').href).toBe('https://a.example/spec.yaml')
  })

  it.each([
    ['pas une url', 'URL de spec invalide'],
    ['file:///etc/passwd', 'seules les adresses http et https'],
    ['ftp://a.example/spec.json', 'seules les adresses http et https'],
    ['https://u:p@a.example/spec.json', 'identifiants'],
  ])('refuse %s', (raw, message) => {
    expect(() => parseSpecUrl(raw)).toThrow(message)
  })
})

describe('downloadSpec', () => {
  it('renvoie le texte et l’URL finale', async () => {
    const fetchText = fake({ 'https://a.example/openapi.json': ok('{"openapi":"3.0.0"}') })
    const result = await downloadSpec('https://a.example/openapi.json', fetchText)
    expect(result.text).toBe('{"openapi":"3.0.0"}')
    expect(result.url.href).toBe('https://a.example/openapi.json')
  })

  it('suit les redirections relatives et absolues', async () => {
    const fetchText = fake({
      'http://a.example/spec': redirect('https://a.example/spec'),
      'https://a.example/spec': redirect('/v2/spec.yaml', 301),
      'https://a.example/v2/spec.yaml': ok('openapi: 3.0.0'),
    })
    const result = await downloadSpec('http://a.example/spec', fetchText)
    expect(result.url.href).toBe('https://a.example/v2/spec.yaml')
    expect(fetchText).toHaveBeenCalledTimes(3)
  })

  it('refuse une redirection vers un autre protocole', async () => {
    const fetchText = fake({ 'https://a.example/spec': redirect('file:///etc/passwd') })
    const err = await failure(downloadSpec('https://a.example/spec', fetchText))
    expect(err.status).toBe(400)
  })

  it('refuse une redirection avec identifiants', async () => {
    const fetchText = fake({ 'https://a.example/spec': redirect('https://u:p@b.example/spec') })
    expect((await failure(downloadSpec('https://a.example/spec', fetchText))).status).toBe(400)
  })

  it('s’arrête après 5 redirections', async () => {
    const fetchText = vi.fn<FetchSpecText>(async (url) => redirect(`${url.href}x`))
    const err = await failure(downloadSpec('https://a.example/s', fetchText))
    expect(err.message).toContain('Trop de redirections')
    expect(fetchText).toHaveBeenCalledTimes(6)
  })

  it('statut non 2xx → 502 avec le statut', async () => {
    const err = await failure(downloadSpec('https://a.example/absent.json', fake({})))
    expect(err.status).toBe(502)
    expect(err.message).toContain('404')
  })

  it.each([
    [{ error: 'FORBIDDEN_HOST', message: 'Hôte refusé' } as const, 400],
    [{ error: 'TOO_LARGE', message: 'trop' } as const, 422],
    [{ error: 'TIMEOUT', message: 'délai' } as const, 504],
    [{ error: 'NETWORK', message: 'Erreur réseau (ECONNREFUSED)' } as const, 502],
  ])('erreur de téléchargement %o → %i', async (error, status) => {
    const fetchText = vi.fn<FetchSpecText>(async () => error)
    expect((await failure(downloadSpec('https://a.example/s', fetchText))).status).toBe(status)
  })
})
