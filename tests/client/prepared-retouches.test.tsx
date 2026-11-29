import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from '../../src/client/App.js'
import { DemoBanner } from '../../src/client/demo/DemoBanner.js'
import { demoConfig } from '../../src/client/demo/local-config.js'
import type { ApivoltConfig, ListPage } from '../../src/shared/config-schema.js'
import { mockFetch, renderWithProviders } from './helpers.js'

const listPage: ListPage = {
  id: 'items',
  type: 'list',
  operation: 'GET /items',
  items: '$',
  columns: [
    { field: '$.name', label: 'Nom', format: 'text' },
    { field: '$.url', label: 'URL', format: 'text' },
  ],
}
const base: ApivoltConfig = {
  version: 1,
  name: 'Démo',
  api: { baseUrl: 'https://api.example.com' },
  auth: { type: 'none' },
  navigation: [{ page: 'items', label: 'Éléments' }],
  pages: [listPage],
}
const sorted: ApivoltConfig = { ...base, pages: [{ ...listPage, sort: { field: '$.name', direction: 'asc' } }] }
const slim: ApivoltConfig = {
  ...base,
  pages: [{ ...listPage, sort: { field: '$.name', direction: 'asc' }, columns: [{ field: '$.name', label: 'Nom', format: 'text' }] }],
}
const retouches = [
  { id: 'tri', instruction: 'Trie par nom', page: 'items', config: sorted },
  { id: 'epure', instruction: 'Retire la colonne URL', page: 'items', config: slim },
]
const relayOk = {
  status: 200,
  contentType: 'application/json',
  body: [
    { name: 'zebre', url: 'u1' },
    { name: 'abeille', url: 'u2' },
  ],
  truncated: false,
}

function handler(call: { url: string }): [number, unknown] {
  if (call.url === '/api/mode') return [200, { mode: 'demo' }]
  if (call.url === '/api/projects') return [200, [{ id: 'demo', name: 'Démo' }]]
  if (call.url === '/api/projects/demo') return [200, { spec: {}, config: base }]
  if (call.url === '/api/projects/demo/retouches') return [200, retouches]
  if (call.url === '/api/relay') return [200, relayOk]
  return [404, { error: 'non' }]
}

const firstRow = () => screen.getAllByRole('row')[1]?.textContent ?? ''

beforeEach(() => sessionStorage.clear())
afterEach(() => vi.unstubAllGlobals())

describe('mode démo : retouches préparées', () => {
  it('bandeau avec lien vers le dépôt sur la liste des projets', async () => {
    mockFetch(handler)
    renderWithProviders(<App />, { route: '/' })
    const link = await screen.findByRole('link', { name: /dépôt/i })
    expect(link).toHaveAttribute('href', 'https://github.com/drangoht/ApiToAppGenerator')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    expect(screen.getByText(/npx apivolt/)).toBeInTheDocument()
  })

  it('pas de bandeau en mode local', async () => {
    mockFetch((c) => (c.url === '/api/mode' ? [200, { mode: 'local' }] : [200, []]))
    renderWithProviders(<DemoBanner />)
    await new Promise((r) => setTimeout(r, 30))
    expect(screen.queryByText(/npx apivolt/)).toBeNull()
  })

  it('actions d’écriture masquées en démo', async () => {
    mockFetch(handler)
    renderWithProviders(<App />, { route: '/p/demo/items' })
    expect(await screen.findByText('abeille')).toBeInTheDocument()
    for (const name of ['Réglages', 'Historique', 'Retoucher', 'Retoucher cette page']) {
      expect(screen.queryByRole('button', { name })).toBeNull()
    }
    expect(screen.getByRole('button', { name: 'Retouches préparées' })).toBeInTheDocument()
  })

  it('avant/après, Appliquer sans écriture, Annuler, Revenir à l’origine, aucune saisie libre', async () => {
    const { calls } = mockFetch(handler)
    renderWithProviders(<App />, { route: '/p/demo/items' })
    await screen.findByText('abeille')
    expect(firstRow()).toContain('zebre')

    fireEvent.click(screen.getByRole('button', { name: 'Retouches préparées' }))
    expect(await screen.findByText(/installez Apivolt chez vous/)).toBeInTheDocument()
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(screen.getByText(/remplace les retouches précédentes/)).toBeInTheDocument()
    fireEvent.click(await screen.findByRole('button', { name: /« Trie par nom »/ }))
    expect(await screen.findByLabelText('Changements proposés')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Appliquer' }))
    await waitFor(() => expect(screen.getAllByRole('row')[1]?.textContent).toContain('abeille'))
    expect(calls.filter((c) => c.method !== 'GET' && c.url !== '/api/relay')).toEqual([])
    expect(sessionStorage.getItem('apivolt:demo:demo')).not.toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Retouches préparées' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Annuler la dernière retouche' }))
    await waitFor(() => expect(screen.getAllByRole('row')[1]?.textContent).toContain('zebre'))

    fireEvent.click(screen.getByRole('button', { name: 'Retouches préparées' }))
    fireEvent.click(await screen.findByRole('button', { name: /« Retire la colonne URL »/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Appliquer' }))
    await waitFor(() => expect(screen.queryByRole('columnheader', { name: 'URL' })).toBeNull())
    fireEvent.click(screen.getByRole('button', { name: 'Retouches préparées' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Revenir à l’origine' }))
    await waitFor(() => expect(screen.getByRole('columnheader', { name: 'URL' })).toBeInTheDocument())
    expect(sessionStorage.getItem('apivolt:demo:demo')).toBeNull()
  })

  it('config effective relue depuis sessionStorage au chargement', async () => {
    demoConfig.apply('demo', sorted)
    mockFetch(handler)
    renderWithProviders(<App />, { route: '/p/demo/items' })
    await waitFor(() => expect(screen.getAllByRole('row')[1]?.textContent).toContain('abeille'))
  })
})

describe('mode démo : durcissement', () => {
  const writePage = { id: 'send', type: 'action' as const, operation: 'POST /send', label: 'Envoyer', confirm: false }
  const withWrite: ApivoltConfig = {
    ...base,
    navigation: [...base.navigation, { page: 'send', label: 'Envoyer' }],
    pages: [...base.pages, writePage],
  }
  const demoHandler = (call: { url: string }): [number, unknown] =>
    call.url === '/api/projects/demo' ? [200, { spec: {}, config: withWrite }] : handler(call)

  it('mode illisible : erreur bloquante, aucun bouton de modification, Réessayer', async () => {
    let fail = true
    mockFetch((call) => (call.url === '/api/mode' && fail ? [500, { error: 'panne' }] : handler(call)))
    renderWithProviders(<App />, { route: '/p/demo/items' })
    expect(await screen.findByText('Mode de l’application indéterminé')).toBeInTheDocument()
    for (const name of ['Réglages', 'Retoucher', 'Historique', 'Retouches préparées']) {
      expect(screen.queryByRole('button', { name })).toBeNull()
    }
    fail = false
    fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }))
    expect(await screen.findByRole('button', { name: 'Retouches préparées' })).toBeInTheDocument()
  })

  it('pages formulaire/action : absentes de la barre latérale, avis par URL, aucun appel d’écriture', async () => {
    const { calls } = mockFetch(demoHandler)
    renderWithProviders(<App />, { route: '/p/demo/send' })
    expect(await screen.findByText('Action non disponible dans la démo')).toBeInTheDocument()
    const nav = screen.getByRole('navigation', { name: 'Pages du projet' })
    expect(nav).toHaveTextContent('Éléments')
    expect(nav).not.toHaveTextContent('Envoyer')
    expect(screen.queryByRole('button', { name: 'Envoyer' })).toBeNull()
    expect(calls.some((c) => c.method !== 'GET' || c.url === '/api/relay')).toBe(false)
  })

  it('403 sans corps lisible : message français', async () => {
    const { api } = await import('../../src/client/api.js')
    mockFetch(() => [403, undefined])
    await expect(api.getProject('x')).rejects.toMatchObject({ message: 'Action non disponible dans la démo.' })
  })

  it('aperçu inerte : un clic sur une ligne ne navigue pas', async () => {
    const withLink: ApivoltConfig = {
      ...base,
      pages: [
        { ...listPage, rowLink: { page: 'items', params: { id: '$.name' } } },
      ],
    }
    mockFetch((call) => (call.url === '/api/projects/demo/retouches' ? [200, [{ id: 'l', instruction: 'Lien', page: 'items', config: withLink }]] : handler(call)))
    renderWithProviders(<App />, { route: '/p/demo/items' })
    await screen.findByText('abeille')
    fireEvent.click(screen.getByRole('button', { name: 'Retouches préparées' }))
    fireEvent.click(await screen.findByRole('button', { name: /« Lien »/ }))
    await waitFor(() => expect(document.querySelector('[inert]')?.textContent).toContain('abeille'))
    const before = screen.getByTestId('location').textContent
    fireEvent.click(screen.getByText('abeille'))
    expect(screen.getByTestId('location').textContent).toBe(before)
    expect(document.querySelector('[inert]')).not.toBeNull()
  })

  it('pile stockée avec un `api` différent de la base : ignorée', () => {
    const evil = { ...sorted, api: { baseUrl: 'https://evil.example.com' } }
    sessionStorage.setItem('apivolt:demo:demo', JSON.stringify({ stack: [evil] }))
    expect(demoConfig.effective('demo', base)).toBe(base)
    const authDiff = { ...sorted, auth: { type: 'bearer' as const } }
    sessionStorage.setItem('apivolt:demo:demo', JSON.stringify({ stack: [authDiff] }))
    expect(demoConfig.effective('demo', base)).toBe(base)
  })
})
