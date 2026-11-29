import { serve, type ServerType } from '@hono/node-server'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createApp } from '../src/server/app.js'
import { loadDemo } from '../src/server/demo/demo-mode.js'
import { probe } from '../src/server/healthcheck.js'

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
  files: string[]
  bin: Record<string, string>
  private?: boolean
  scripts: Record<string, string>
}

describe('paquet npm', () => {
  it('publie dist et demo seulement (plus la documentation)', () => {
    expect(pkg.files).toEqual(expect.arrayContaining(['dist', 'demo', 'README.md']))
    expect(pkg.files).not.toContain('src')
    expect(pkg.files).not.toContain('tests')
    expect(pkg.private).not.toBe(true)
    expect(pkg.scripts.prepublishOnly).toContain('build')
  })

  it("l'entrée CLI commence par un shebang node", () => {
    const source = readFileSync(new URL('../src/server/cli.ts', import.meta.url), 'utf8')
    expect(source.startsWith('#!/usr/bin/env node')).toBe(true)
    expect(pkg.bin.apivolt).toBe('dist/server/cli.js')
  })
})

describe('livraison', () => {
  it('le HEALTHCHECK lance la sonde compilée', () => {
    const dockerfile = readFileSync(new URL('../Dockerfile', import.meta.url), 'utf8')
    expect(dockerfile).toContain('"dist/server/healthcheck.js"')
  })

  describe('sonde contre le mode démo', () => {
    const PUBLIC_HOST = 'demo.apivolt.example'
    let server: ServerType
    let port: number

    beforeAll(async () => {
      const demo = await loadDemo(path.join(import.meta.dirname, '../demo/projects'), () => {})
      const app = createApp({
        mode: 'demo',
        projectsDir: path.join(import.meta.dirname, '../demo/projects'),
        host: '127.0.0.1',
        port: 0,
        publicHost: PUBLIC_HOST,
        demo,
      })
      await new Promise<void>((resolve) => {
        server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 }, (info) => {
          port = info.port
          resolve()
        })
      })
    })

    afterAll(() => {
      server.close()
    })

    it("réussit avec l'hôte public attendu", async () => {
      expect(await probe({ APIVOLT_PORT: String(port), APIVOLT_PUBLIC_HOST: PUBLIC_HOST })).toBe(true)
    })

    it('échoue avec un autre hôte (421)', async () => {
      expect(await probe({ APIVOLT_PORT: String(port), APIVOLT_PUBLIC_HOST: 'autre.example' })).toBe(false)
    })

    it('échoue si rien n\'écoute', async () => {
      expect(await probe({ APIVOLT_PORT: '1', APIVOLT_PUBLIC_HOST: PUBLIC_HOST })).toBe(false)
    })
  })

  it('repository déclaré (npm publish --provenance)', () => {
    const full = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { repository?: { url?: string } }
    expect(full.repository?.url).toContain('github.com/drangoht/ApiToAppGenerator')
  })
})
