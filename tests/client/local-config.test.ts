import { beforeEach, describe, expect, it } from 'vitest'
import { demoConfig } from '../../src/client/demo/local-config.js'
import type { ApivoltConfig } from '../../src/shared/config-schema.js'

const mk = (name: string): ApivoltConfig => ({
  version: 1,
  name,
  api: { baseUrl: 'https://a.example.com' },
  auth: { type: 'none' },
  navigation: [],
  pages: [],
})

beforeEach(() => sessionStorage.clear())

describe('local-config', () => {
  it('sans retouche : la config de base', () => {
    const base = mk('base')
    expect(demoConfig.effective('p', base)).toBe(base)
    expect(demoConfig.canUndo('p')).toBe(false)
  })
  it('apply empile, undo dépile sans descendre sous la base, reset vide', () => {
    const base = mk('base')
    demoConfig.apply('p', mk('un'))
    demoConfig.apply('p', mk('deux'))
    expect(demoConfig.effective('p', base).name).toBe('deux')
    demoConfig.undo('p')
    expect(demoConfig.effective('p', base).name).toBe('un')
    demoConfig.undo('p')
    demoConfig.undo('p')
    expect(demoConfig.effective('p', base)).toBe(base)
    demoConfig.apply('p', mk('trois'))
    demoConfig.reset('p')
    expect(demoConfig.effective('p', base)).toBe(base)
    expect(sessionStorage.getItem('apivolt:demo:p')).toBeNull()
  })
  it('données corrompues ou invalides : ignorées', () => {
    const base = mk('base')
    sessionStorage.setItem('apivolt:demo:p', '{pas du json')
    expect(demoConfig.effective('p', base)).toBe(base)
    sessionStorage.setItem('apivolt:demo:p', JSON.stringify({ stack: [{ version: 1 }] }))
    expect(demoConfig.effective('p', base)).toBe(base)
  })
  it('un projet n’influence pas l’autre', () => {
    demoConfig.apply('a', mk('A'))
    expect(demoConfig.effective('b', mk('base')).name).toBe('base')
  })
})
