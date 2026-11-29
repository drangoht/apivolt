import { describe, expect, it } from 'vitest'
import { createApp } from '../src/server/app.js'
import type { ServerOptions } from '../src/server/options.js'

function testOptions(overrides: Partial<ServerOptions> = {}): ServerOptions {
  return { mode: 'local', projectsDir: 'apivolt-projects', host: '127.0.0.1', port: 4317, token: 'test', ...overrides }
}

describe('squelette serveur', () => {
  it('répond 200 et { ok: true } sur /api/health', async () => {
    const res = await createApp(testOptions()).request('http://127.0.0.1:4317/api/health', {
      headers: { host: '127.0.0.1:4317' },
    })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
  })
})
