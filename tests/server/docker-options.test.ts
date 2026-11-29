import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import { loadOptions } from '../../src/server/options.js'

const root = new URL('../../', import.meta.url)
const dockerfile = readFileSync(new URL('Dockerfile', root), 'utf8')

/** Arguments du CMD (forme JSON) de la dernière étape, après `node dist/server/cli.js`. */
function dockerCmdArgs(): string[] {
  const lines = dockerfile.split(/\r?\n/).filter((l) => l.startsWith('CMD '))
  const cmd = JSON.parse(lines.at(-1)!.slice(4)) as string[]
  expect(cmd.slice(0, 2)).toEqual(['node', 'dist/server/cli.js'])
  return cmd.slice(2)
}

/** Variables `ENV` de la dernière étape (`ENV A=1 \` sur plusieurs lignes). */
function dockerEnv(): Record<string, string> {
  const lastStage = dockerfile.slice(dockerfile.lastIndexOf('\nFROM '))
  const joined = lastStage.replace(/\\\r?\n/g, ' ')
  const env: Record<string, string> = {}
  for (const line of joined.split(/\r?\n/)) {
    if (!line.startsWith('ENV ')) continue
    for (const pair of line.slice(4).trim().split(/\s+/)) {
      const eq = pair.indexOf('=')
      env[pair.slice(0, eq)] = pair.slice(eq + 1)
    }
  }
  return env
}

function composeEnv(): Record<string, string> {
  const compose = parse(readFileSync(new URL('deploy/docker-compose.demo.yml', root), 'utf8')) as {
    services: { apivolt: { environment: Record<string, string> } }
  }
  return compose.services.apivolt.environment
}

describe('image Docker : la même commande démarre dans les deux modes', () => {
  it('mode local (docker run sans variable) : projets dans /data, écoute 0.0.0.0', () => {
    const options = loadOptions(dockerCmdArgs(), dockerEnv())
    expect(options).toMatchObject({ mode: 'local', projectsDir: '/data', host: '0.0.0.0', open: false })
  })

  it('mode démo (docker-compose.demo.yml) : options valides', () => {
    const options = loadOptions(dockerCmdArgs(), { ...dockerEnv(), ...composeEnv() })
    expect(options).toMatchObject({ mode: 'demo', host: '0.0.0.0', publicHost: 'apivolt.thognard.net', open: false })
  })
})
