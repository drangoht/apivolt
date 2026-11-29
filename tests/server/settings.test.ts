import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LlmSettingsError, loadLlmSettings } from '../../src/server/llm/settings.js'

let home: string

beforeEach(async () => {
  home = await mkdtemp(path.join(os.tmpdir(), 'apivolt-settings-'))
})
afterEach(async () => {
  await rm(home, { recursive: true, force: true })
})

async function writeSettings(content: string) {
  await mkdir(path.join(home, '.apivolt'), { recursive: true })
  await writeFile(path.join(home, '.apivolt', 'settings.json'), content, 'utf8')
}

describe('loadLlmSettings', () => {
  it('fichier absent et aucune variable : undefined', () => {
    expect(loadLlmSettings({}, home)).toBeUndefined()
  })

  it('variables seules', () => {
    expect(
      loadLlmSettings(
        { APIVOLT_LLM_MODEL: 'gpt-x', APIVOLT_LLM_API_KEY: 'k-env', APIVOLT_LLM_BASE_URL: 'https://llm.test/v1' },
        home,
      ),
    ).toEqual({ model: 'gpt-x', apiKey: 'k-env', baseUrl: 'https://llm.test/v1' })
  })

  it('fichier seul', async () => {
    await writeSettings(JSON.stringify({ model: 'llama3', baseUrl: 'http://127.0.0.1:11434/v1' }))
    expect(loadLlmSettings({}, home)).toEqual({ model: 'llama3', baseUrl: 'http://127.0.0.1:11434/v1' })
  })

  it('les variables d’environnement l’emportent, champ par champ', async () => {
    await writeSettings(JSON.stringify({ model: 'fichier', apiKey: 'k-fichier', baseUrl: 'https://fichier.test/v1' }))
    expect(loadLlmSettings({ APIVOLT_LLM_MODEL: 'env' }, home)).toEqual({
      model: 'env',
      apiKey: 'k-fichier',
      baseUrl: 'https://fichier.test/v1',
    })
    expect(loadLlmSettings({ APIVOLT_LLM_API_KEY: 'k-env', APIVOLT_LLM_BASE_URL: '' }, home)).toEqual({
      model: 'fichier',
      apiKey: 'k-env',
      baseUrl: 'https://fichier.test/v1',
    })
  })

  it('aucun modèle (fichier sans model, variables vides) : undefined', async () => {
    await writeSettings(JSON.stringify({ apiKey: 'k-fichier' }))
    expect(loadLlmSettings({ APIVOLT_LLM_MODEL: '' }, home)).toBeUndefined()
  })

  it('fichier illisible ou invalide : erreur claire, sans le contenu du fichier', async () => {
    await writeSettings('{ "apiKey": "sk-secret-123", ')
    expect(() => loadLlmSettings({}, home)).toThrow(LlmSettingsError)
    try {
      loadLlmSettings({}, home)
    } catch (err) {
      expect((err as Error).message).not.toContain('sk-secret-123')
    }
    await writeSettings(JSON.stringify({ model: 3, apiKey: 'sk-secret-123' }))
    expect(() => loadLlmSettings({}, home)).toThrow(/settings\.json/)
    try {
      loadLlmSettings({}, home)
    } catch (err) {
      expect((err as Error).message).not.toContain('sk-secret-123')
    }
  })

  it('timeoutSeconds : fichier, puis APIVOLT_LLM_TIMEOUT qui l’emporte', async () => {
    await writeSettings(JSON.stringify({ model: 'm', timeoutSeconds: 600 }))
    expect(loadLlmSettings({}, home)).toEqual({ model: 'm', timeoutSeconds: 600 })
    expect(loadLlmSettings({ APIVOLT_LLM_TIMEOUT: '300' }, home)).toEqual({ model: 'm', timeoutSeconds: 300 })
    expect(loadLlmSettings({ APIVOLT_LLM_TIMEOUT: '' }, home)).toEqual({ model: 'm', timeoutSeconds: 600 })
  })

  it.each(['abc', '5', '4000', '12.5', '-30'])('APIVOLT_LLM_TIMEOUT=%s refusé', (value) => {
    expect(() => loadLlmSettings({ APIVOLT_LLM_MODEL: 'm', APIVOLT_LLM_TIMEOUT: value }, home)).toThrow(/APIVOLT_LLM_TIMEOUT/)
  })

  it.each([5, 4000, 30.5, '600'])('timeoutSeconds=%s refusé dans le fichier', async (value) => {
    await writeSettings(JSON.stringify({ model: 'm', timeoutSeconds: value }))
    expect(() => loadLlmSettings({}, home)).toThrow(/timeoutSeconds/)
  })

  it('baseUrl non http(s) refusée', async () => {
    expect(() => loadLlmSettings({ APIVOLT_LLM_MODEL: 'm', APIVOLT_LLM_BASE_URL: 'file:///etc' }, home)).toThrow(
      LlmSettingsError,
    )
  })
})
