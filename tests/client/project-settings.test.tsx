import { fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ProjectSettings } from '../../src/client/pages/ProjectSettings.js'
import type { ApivoltConfig } from '../../src/shared/config-schema.js'
import { mockFetch, renderWithProviders } from './helpers.js'

const config: ApivoltConfig = {
  version: 1,
  name: 'API',
  api: { baseUrl: 'https://api.example.com' },
  auth: { type: 'bearer' },
  navigation: [],
  pages: [],
}

function renderSettings(onHostChanged = () => {}) {
  return renderWithProviders(
    <ProjectSettings projectId="p" config={config} onClose={() => {}} onHostChanged={onHostChanged} />,
  )
}

beforeEach(() => localStorage.clear())
afterEach(() => vi.unstubAllGlobals())

describe('ProjectSettings', () => {
  it('même hôte : PUT avec X-Apivolt-Manual, identifiant conservé', async () => {
    localStorage.setItem('apivolt:cred:p', 'secret')
    const { calls, fn } = mockFetch(() => [200, { ok: true }])
    renderSettings()
    fireEvent.change(screen.getByLabelText('URL de base'), { target: { value: 'https://api.example.com/v2' } })
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
    await vi.waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0]!.method).toBe('PUT')
    expect(calls[0]!.url).toBe('/api/projects/p/config')
    expect((calls[0]!.body as ApivoltConfig).api.baseUrl).toBe('https://api.example.com/v2')
    const init = fn.mock.calls[0]![1] as RequestInit
    expect(init.headers).toMatchObject({ 'X-Apivolt-Manual': '1' })
    expect(localStorage.getItem('apivolt:cred:p')).toBe('secret')
  })

  it('changement d’hôte → identifiant oublié', async () => {
    localStorage.setItem('apivolt:cred:p', 'secret')
    const onHostChanged = vi.fn()
    const { calls } = mockFetch(() => [200, { ok: true }])
    renderSettings(onHostChanged)
    fireEvent.change(screen.getByLabelText('URL de base'), { target: { value: 'https://autre.example.org' } })
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
    await vi.waitFor(() => expect(onHostChanged).toHaveBeenCalled())
    expect(calls).toHaveLength(1)
    expect(localStorage.getItem('apivolt:cred:p')).toBeNull()
  })

  it('auth apiKey : envoie in et name ; erreur de validation affichée', async () => {
    const { calls } = mockFetch(() => [400, { error: 'api.baseUrl : URL http ou https attendue' }])
    renderSettings()
    fireEvent.change(screen.getByLabelText('Authentification'), { target: { value: 'apiKey' } })
    fireEvent.change(screen.getByLabelText('Nom du paramètre'), { target: { value: 'X-Key' } })
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('URL http ou https attendue')
    expect((calls[0]!.body as ApivoltConfig).auth).toEqual({ type: 'apiKey', in: 'header', name: 'X-Key' })
  })
})
