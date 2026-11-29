import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ProjectError, ProjectStore, ReadOnlyError } from '../../src/server/projects/store.js'
import type { ApivoltConfig } from '../../src/shared/config-schema.js'

const spec = {
  openapi: '3.0.0',
  info: { title: 't', version: '1' },
  paths: { '/ping': { get: { responses: { '200': { description: 'ok' } } } } },
}
const makeConfig = (name: string): ApivoltConfig => ({
  version: 1,
  name,
  api: { baseUrl: 'https://api.example.com' },
  auth: { type: 'none' },
  navigation: [],
  pages: [],
})

let tmp: string
let root: string
beforeEach(async () => {
  tmp = await mkdtemp(path.join(os.tmpdir(), 'apivolt-store-'))
  root = path.join(tmp, 'projects')
})
afterEach(async () => {
  await rm(tmp, { recursive: true, force: true })
})

describe('ProjectStore', () => {
  it('crée puis relit un projet', async () => {
    const store = new ProjectStore(root, { readOnly: false })
    const id = await store.create('Poke API', spec, makeConfig('Poke'))
    expect(id).toBe('poke-api')
    const project = await store.get(id)
    expect(project.config.name).toBe('Poke')
    expect(project.spec.info.title).toBe('t')
    expect(await store.list()).toEqual([{ id: 'poke-api', name: 'Poke' }])
    expect(existsSync(path.join(root, id, 'history'))).toBe(true)
  })

  it('rend les ids uniques', async () => {
    const store = new ProjectStore(root, { readOnly: false })
    expect(await store.create('Demo', spec, makeConfig('A'))).toBe('demo')
    expect(await store.create('Demo', spec, makeConfig('B'))).toBe('demo-2')
  })

  it("saveConfig archive l'ancienne version et restore revient en arrière", async () => {
    const store = new ProjectStore(root, { readOnly: false })
    const id = await store.create('p', spec, makeConfig('v1'))
    await store.saveConfig(id, makeConfig('v2'))
    const versions = await store.history(id)
    expect(versions).toHaveLength(1)
    expect(versions[0]).not.toContain(':')
    expect((await store.get(id)).config.name).toBe('v2')
    await store.restore(id, versions[0]!)
    expect((await store.get(id)).config.name).toBe('v1')
    expect(await store.history(id)).toHaveLength(2)
  })

  it('garde les 50 dernières versions', async () => {
    const store = new ProjectStore(root, { readOnly: false })
    const id = await store.create('p', spec, makeConfig('v0'))
    for (let i = 1; i <= 55; i++) await store.saveConfig(id, makeConfig(`v${i}`))
    expect(await store.history(id)).toHaveLength(50)
  })

  it.each(['../evil', '..\\evil', 'C:\\evil', '/etc/passwd', 'a/../../b'])(
    "normalise l'id %s sans sortir de rootDir",
    async (name) => {
      const store = new ProjectStore(root, { readOnly: false })
      const id = await store.create(name, spec, makeConfig('x'))
      expect(id).toMatch(/^[a-z0-9-]+$/)
      expect(await readdir(tmp)).toEqual(['projects'])
      expect(await readdir(root)).toContain(id)
    },
  )

  it('refuse un nom sans caractère utilisable', async () => {
    const store = new ProjectStore(root, { readOnly: false })
    await expect(store.create('../..', spec, makeConfig('x'))).rejects.toBeInstanceOf(ProjectError)
  })

  it('refuse les ids et versions hors format dans get / restore / history', async () => {
    const store = new ProjectStore(root, { readOnly: false })
    await expect(store.get('../x')).rejects.toBeInstanceOf(ProjectError)
    await expect(store.history('..\\x')).rejects.toBeInstanceOf(ProjectError)
    const id = await store.create('p', spec, makeConfig('x'))
    await expect(store.restore(id, '../../apivolt.json')).rejects.toBeInstanceOf(ProjectError)
  })

  it('list isole un apivolt.json invalide et renvoie les autres normalement', async () => {
    const store = new ProjectStore(root, { readOnly: false })
    await store.create('bon', spec, makeConfig('Bon'))
    const bad = await store.create('mauvais', spec, makeConfig('Mauvais'))
    await writeFile(path.join(root, bad, 'apivolt.json'), '{"version": 1}')
    await mkdir(path.join(root, 'sans-fichiers'))
    const list = await store.list()
    expect(list.find((p) => p.id === 'bon')).toEqual({ id: 'bon', name: 'Bon' })
    expect(list.find((p) => p.id === 'mauvais')?.error).toMatch(/invalide/)
    expect(list.find((p) => p.id === 'sans-fichiers')?.error).toMatch(/manquant/)
    await expect(store.get(bad)).rejects.toBeInstanceOf(ProjectError)
  })

  it('saveConfig et restore sur un projet inexistant ne laissent aucun dossier', async () => {
    const store = new ProjectStore(root, { readOnly: false })
    await store.create('autre', spec, makeConfig('x'))
    await expect(store.saveConfig('ghost', makeConfig('y'))).rejects.toBeInstanceOf(ProjectError)
    await expect(store.restore('ghost', '2026-01-01T00-00-00.000Z.json')).rejects.toBeInstanceOf(ProjectError)
    expect(await readdir(root)).toEqual(['autre'])
    expect(await store.create('ghost', spec, makeConfig('z'))).toBe('ghost')
  })

  it("list renvoie [] si le dossier n'existe pas", async () => {
    expect(await new ProjectStore(root, { readOnly: true }).list()).toEqual([])
  })

  it('lève ReadOnlyError pour toute écriture en lecture seule', async () => {
    const rw = new ProjectStore(root, { readOnly: false })
    const id = await rw.create('p', spec, makeConfig('x'))
    await rw.saveConfig(id, makeConfig('y'))
    const [version] = await rw.history(id)
    const ro = new ProjectStore(root, { readOnly: true })
    expect((await ro.get(id)).config.name).toBe('y')
    await expect(ro.create('q', spec, makeConfig('x'))).rejects.toBeInstanceOf(ReadOnlyError)
    await expect(ro.saveConfig(id, makeConfig('z'))).rejects.toBeInstanceOf(ReadOnlyError)
    await expect(ro.restore(id, version!)).rejects.toBeInstanceOf(ReadOnlyError)
    expect(existsSync(path.join(root, 'q'))).toBe(false)
  })
})
