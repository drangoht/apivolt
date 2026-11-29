import { fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Route, Routes } from 'react-router'
import { ProjectPage } from '../../src/client/pages/ProjectPage.js'
import type { ApivoltConfig } from '../../src/shared/config-schema.js'
import { mockFetch as rawMockFetch, renderWithProviders, type FetchCall } from './helpers.js'

/** Comme `mockFetch`, avec le mode local répondu par défaut (le mode doit être connu pour afficher un projet). */
const mockFetch = (handler: (call: FetchCall) => [number, unknown]) =>
  rawMockFetch((call) => (call.url === '/api/mode' ? [200, { mode: 'local' }] : handler(call)))

function makeConfig(auth: ApivoltConfig['auth']): ApivoltConfig {
  return {
    version: 1,
    name: 'API privée',
    api: { baseUrl: 'https://api.example.com' },
    auth,
    navigation: [{ page: 'items', label: 'Éléments' }],
    pages: [
      {
        id: 'items',
        type: 'list',
        operation: 'GET /items',
        items: '$',
        columns: [{ field: '$.name', label: 'Nom', format: 'text' }],
      },
    ],
  }
}

function renderProject(route: string) {
  return renderWithProviders(
    <Routes>
      <Route path="/p/:id/:pageId?" element={<ProjectPage />} />
    </Routes>,
    { route },
  )
}

const relayOk = { status: 200, contentType: 'application/json', body: [{ name: 'premier' }], truncated: false }

beforeEach(() => localStorage.clear())
afterEach(() => vi.unstubAllGlobals())

describe('ProjectPage', () => {
  it('auth bearer sans identifiant → formulaire de saisie, aucun appel au relais', async () => {
    const { calls } = mockFetch((call) =>
      call.url === '/api/projects/prive' ? [200, { spec: {}, config: makeConfig({ type: 'bearer' }) }] : [200, relayOk],
    )
    renderProject('/p/prive/items')
    expect(await screen.findByLabelText('Jeton')).toBeInTheDocument()
    expect(screen.getByRole('navigation')).toHaveTextContent('Éléments')
    expect(calls.some((c) => c.url === '/api/relay')).toBe(false)
  })

  it('identifiant saisi → stocké par projet et envoyé au relais', async () => {
    const { calls } = mockFetch((call) =>
      call.url === '/api/projects/prive' ? [200, { spec: {}, config: makeConfig({ type: 'bearer' }) }] : [200, relayOk],
    )
    renderProject('/p/prive/items')
    fireEvent.change(await screen.findByLabelText('Jeton'), { target: { value: 'secret-123' } })
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
    expect(await screen.findByText('premier')).toBeInTheDocument()
    expect(localStorage.getItem('apivolt:cred:prive')).toBe('secret-123')
    const relayCall = calls.find((c) => c.url === '/api/relay')
    expect(relayCall?.body).toMatchObject({ projectId: 'prive', operation: 'GET /items', credential: 'secret-123' })

    fireEvent.click(screen.getByRole('button', { name: /Oublier l’identifiant/ }))
    expect(localStorage.getItem('apivolt:cred:prive')).toBeNull()
    expect(await screen.findByLabelText('Jeton')).toBeInTheDocument()
  })

  it('le cache de requêtes ne contient jamais l’identifiant dans ses clés', async () => {
    mockFetch((call) =>
      call.url === '/api/projects/prive' ? [200, { spec: {}, config: makeConfig({ type: 'bearer' }) }] : [200, relayOk],
    )
    localStorage.setItem('apivolt:cred:prive', 'jeton-tres-secret')
    const { queryClient } = renderProject('/p/prive/items')
    expect(await screen.findByText('premier')).toBeInTheDocument()
    const keys = queryClient.getQueryCache().getAll().map((q) => JSON.stringify(q.queryKey))
    expect(keys.some((k) => k.startsWith('["relay"'))).toBe(true)
    expect(keys.join(' ')).not.toContain('jeton-tres-secret')
  })

  it('basic : utilisateur + mot de passe stockés en « utilisateur:mot de passe »', async () => {
    mockFetch((call) =>
      call.url === '/api/projects/prive' ? [200, { spec: {}, config: makeConfig({ type: 'basic' }) }] : [200, relayOk],
    )
    renderProject('/p/prive/items')
    fireEvent.change(await screen.findByLabelText('Utilisateur'), { target: { value: 'alice' } })
    fireEvent.change(screen.getByLabelText('Mot de passe'), { target: { value: 'p:ss' } })
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
    expect(await screen.findByText('premier')).toBeInTheDocument()
    expect(localStorage.getItem('apivolt:cred:prive')).toBe('alice:p:ss')
  })

  it('auth none → aucun identifiant envoyé', async () => {
    const { calls } = mockFetch((call) =>
      call.url === '/api/projects/prive' ? [200, { spec: {}, config: makeConfig({ type: 'none' }) }] : [200, relayOk],
    )
    localStorage.setItem('apivolt:cred:prive', 'ancien')
    renderProject('/p/prive/items')
    expect(await screen.findByText('premier')).toBeInTheDocument()
    expect(calls.find((c) => c.url === '/api/relay')?.body).not.toHaveProperty('credential')
  })

  it('projet en erreur de configuration → message lisible', async () => {
    const { calls } = mockFetch(() => [
      422,
      { error: 'casse/apivolt.json invalide : pages.0.items : JSONPath invalide ; navigation.0.page : requis' },
    ])
    renderProject('/p/casse')
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Impossible d’ouvrir ce projet')
    expect(alert).toHaveTextContent('pages.0.items : JSONPath invalide')
    expect(alert).toHaveTextContent('navigation.0.page : requis')
    expect(calls.some((c) => c.url === '/api/relay')).toBe(false)
  })

  it('sans page dans l’URL → première page de la navigation', async () => {
    mockFetch((call) =>
      call.url === '/api/projects/prive' ? [200, { spec: {}, config: makeConfig({ type: 'none' }) }] : [200, relayOk],
    )
    renderProject('/p/prive')
    expect(await screen.findByText('premier')).toBeInTheDocument()
    expect(screen.getByTestId('location')).toHaveTextContent('/p/prive/items')
  })
})
