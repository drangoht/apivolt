import { describe, expect, it } from 'vitest'
import { dockerLocalWarning, loadOptions, OptionsError } from '../../src/server/options.js'

describe('loadOptions', () => {
  it('valeurs par défaut : local, ./apivolt-projects, 127.0.0.1:4317, ouverture du navigateur', () => {
    expect(loadOptions([], {})).toEqual({
      mode: 'local',
      projectsDir: './apivolt-projects',
      host: '127.0.0.1',
      port: 4317,
      inDocker: false,
      open: true,
    })
  })

  it('dossier, --port, --port=, --no-open', () => {
    expect(loadOptions(['mes-projets', '--port', '5000', '--no-open'], {})).toMatchObject({
      projectsDir: 'mes-projets',
      port: 5000,
      open: false,
    })
    expect(loadOptions(['--port=5001'], {}).port).toBe(5001)
  })

  it('APIVOLT_PORT, que --port remplace', () => {
    expect(loadOptions([], { APIVOLT_PORT: '6000' }).port).toBe(6000)
    expect(loadOptions(['--port', '6001'], { APIVOLT_PORT: '6000' }).port).toBe(6001)
  })

  it('APIVOLT_IN_DOCKER=1 : écoute 0.0.0.0 et pas d’ouverture du navigateur', () => {
    expect(loadOptions([], { APIVOLT_IN_DOCKER: '1' })).toMatchObject({ host: '0.0.0.0', inDocker: true, open: false })
    expect(loadOptions([], { APIVOLT_IN_DOCKER: 'true' }).host).toBe('127.0.0.1')
  })

  it('APIVOLT_MODE=demo', () => {
    expect(loadOptions([], { APIVOLT_MODE: 'demo', APIVOLT_PUBLIC_HOST: 'demo.example' }).mode).toBe('demo')
  })

  it('refuse les valeurs invalides', () => {
    expect(() => loadOptions([], { APIVOLT_MODE: 'prod' })).toThrow(OptionsError)
    expect(() => loadOptions(['--port', '70000'], {})).toThrow(OptionsError)
    expect(() => loadOptions(['--port', 'abc'], {})).toThrow(OptionsError)
    expect(() => loadOptions(['--port'], {})).toThrow(OptionsError)
    expect(() => loadOptions(['--host', 'x'], {})).toThrow(OptionsError)
    expect(() => loadOptions(['a', 'b'], {})).toThrow(OptionsError)
    expect(() => loadOptions([], { APIVOLT_PORT: '0' })).toThrow(OptionsError)
  })
})

describe('loadOptions : APIVOLT_PROJECTS_DIR', () => {
  it('mode local : dossier par défaut si aucun argument, l’argument l’emporte', () => {
    expect(loadOptions([], { APIVOLT_PROJECTS_DIR: '/data' }).projectsDir).toBe('/data')
    expect(loadOptions(['ici'], { APIVOLT_PROJECTS_DIR: '/data' }).projectsDir).toBe('ici')
  })

  it('mode démo : ignoré (les projets viennent de APIVOLT_DEMO_DIR)', () => {
    const options = loadOptions([], {
      APIVOLT_MODE: 'demo',
      APIVOLT_PUBLIC_HOST: 'demo.example',
      APIVOLT_PROJECTS_DIR: '/data',
    })
    expect(options.projectsDir).not.toBe('/data')
  })
})

describe('dockerLocalWarning', () => {
  it('mode local dans Docker : rappelle de publier le port sur 127.0.0.1 seulement', () => {
    const warning = dockerLocalWarning(loadOptions([], { APIVOLT_IN_DOCKER: '1' }))
    expect(warning).toContain('-p 127.0.0.1:4317:4317')
    expect(warning).toMatch(/127\.0\.0\.1/)
  })

  it('reprend le port d’écoute', () => {
    expect(dockerLocalWarning(loadOptions(['--port', '5000'], { APIVOLT_IN_DOCKER: '1' }))).toContain(
      '-p 127.0.0.1:5000:5000',
    )
  })

  it('aucun rappel hors Docker ni en mode démo', () => {
    expect(dockerLocalWarning(loadOptions([], {}))).toBeUndefined()
    const demo = loadOptions([], { APIVOLT_IN_DOCKER: '1', APIVOLT_MODE: 'demo', APIVOLT_PUBLIC_HOST: 'demo.example' })
    expect(dockerLocalWarning(demo)).toBeUndefined()
  })
})
