import { fireEvent, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ProjectProvider } from '../../src/client/project-context.js'
import { ListView } from '../../src/client/renderer/ListView.js'
import type { ApivoltConfig, ListPage } from '../../src/shared/config-schema.js'
import { mockFetch, renderWithProviders } from './helpers.js'

const listPage: ListPage = {
  id: 'get-pokemon',
  type: 'list',
  operation: 'GET /api/v2/pokemon/',
  items: '$.results',
  total: '$.count',
  columns: [
    { field: '$.name', label: 'Nom', format: 'text' },
    { field: '$.url', label: 'URL', format: 'link' },
  ],
  rowLink: { page: 'get-pokemon-id', params: { id: '$.name' } },
}

const config: ApivoltConfig = {
  version: 1,
  name: 'PokeAPI',
  api: { baseUrl: 'https://pokeapi.co' },
  auth: { type: 'none' },
  navigation: [{ page: 'get-pokemon', label: 'Pokémon' }],
  pages: [
    listPage,
    {
      id: 'get-pokemon-id',
      type: 'detail',
      operation: 'GET /api/v2/pokemon/{id}/',
      sections: [{ label: 'Réponse', fields: [{ field: '$', label: 'Réponse', format: 'json' }] }],
    },
  ],
}

const pokeResponse = {
  count: 1302,
  next: 'https://pokeapi.co/api/v2/pokemon/?offset=20&limit=20',
  previous: null,
  results: [
    { name: 'bulbasaur', url: 'https://pokeapi.co/api/v2/pokemon/1/' },
    { name: 'ivysaur', url: 'https://pokeapi.co/api/v2/pokemon/2/' },
  ],
}

function renderList() {
  return renderWithProviders(
    <ProjectProvider value={{ projectId: 'pokeapi', config, credential: undefined }}>
      <ListView page={listPage} />
    </ProjectProvider>,
    { route: '/p/pokeapi/get-pokemon' },
  )
}

afterEach(() => vi.unstubAllGlobals())

describe('ListView', () => {
  it('affiche les colonnes et libellés de la config et les lignes de la réponse', async () => {
    const { calls } = mockFetch(() => [200, { status: 200, contentType: 'application/json', body: pokeResponse, truncated: false }])
    renderList()
    expect(await screen.findByText('bulbasaur')).toBeInTheDocument()
    const headers = screen.getAllByRole('columnheader').map((h) => h.textContent)
    expect(headers).toEqual(['Nom', 'URL'])
    expect(screen.getByText('ivysaur')).toBeInTheDocument()
    expect(calls).toHaveLength(1)
    expect(calls[0]!.url).toBe('/api/relay')
    expect(calls[0]!.method).toBe('POST')
    expect(calls[0]!.body).toEqual({ projectId: 'pokeapi', operation: 'GET /api/v2/pokemon/' })
  })

  it('clic sur une ligne → page de détail avec le paramètre tiré de la ligne', async () => {
    mockFetch(() => [200, { status: 200, contentType: 'application/json', body: pokeResponse, truncated: false }])
    renderList()
    const cell = await screen.findByText('ivysaur')
    fireEvent.click(cell)
    expect(screen.getByTestId('location')).toHaveTextContent('/p/pokeapi/get-pokemon-id?id=ivysaur')
  })

  it('réponse { status: 500 } → message avec le statut et un extrait du corps', async () => {
    mockFetch(() => [200, { status: 500, contentType: 'application/json', body: { detail: 'Boom côté serveur' }, truncated: false }])
    renderList()
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('500')
    expect(within(alert).getByText(/Boom côté serveur/)).toBeInTheDocument()
  })

  it('réponse { error: "TOO_LARGE" } → message avec le code et le détail', async () => {
    mockFetch(() => [502, { error: 'TOO_LARGE', message: 'Réponse trop volumineuse (plus de 5 Mo).' }])
    renderList()
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('TOO_LARGE')
    expect(alert).toHaveTextContent('Réponse trop volumineuse (plus de 5 Mo).')
  })

  it('serveur Apivolt injoignable → « Serveur injoignable »', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))))
    renderList()
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Serveur injoignable')
    expect(alert).not.toHaveTextContent('Appel refusé')
  })

  it('erreur du serveur Apivolt (400 { error }) → message lisible', async () => {
    mockFetch(() => [400, { error: 'Paramètre de chemin manquant : id' }])
    renderList()
    expect(await screen.findByRole('alert')).toHaveTextContent('Paramètre de chemin manquant : id')
  })
})
