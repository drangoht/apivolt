import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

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
