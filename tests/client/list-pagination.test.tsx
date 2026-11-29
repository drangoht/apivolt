import { fireEvent, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ProjectProvider } from '../../src/client/project-context.js'
import { ListView } from '../../src/client/renderer/ListView.js'
import type { ApivoltConfig, ListPage } from '../../src/shared/config-schema.js'
import { mockFetch, renderWithProviders } from './helpers.js'

function setup(pagination: NonNullable<ListPage['pagination']>, extra: Partial<ListPage> = {}) {
  const page: ListPage = {
    id: 'l',
    type: 'list',
    operation: 'GET /api/v2/pokemon/',
    items: '$.results',
    pagination,
    columns: [{ field: '$.name', label: 'Nom', format: 'text' }],
    ...extra,
  }
  const config: ApivoltConfig = {
    version: 1,
    name: 'P',
    api: { baseUrl: 'https://pokeapi.co' },
    auth: { type: 'none' },
    navigation: [],
    pages: [page],
  }
  return (route: string) =>
    renderWithProviders(
      <ProjectProvider value={{ projectId: 'p', config, credential: undefined }}>
        <ListView page={page} />
      </ProjectProvider>,
      { route },
    )
}

const res = (body: unknown): [number, unknown] => [200, { status: 200, contentType: 'application/json', body, truncated: false }]
const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `p${i}` }))

afterEach(() => vi.unstubAllGlobals())

describe('pagination', () => {
  it('offset : envoie limit/offset, Suivant avance dans l’URL, total affiché', async () => {
    const { calls } = mockFetch(() => res({ count: 45, results: rows(20) }))
    setup({ style: 'offset', limit: 'limit', offset: 'offset' }, { total: '$.count' })('/p/p/l')
    await screen.findByText('p0')
    expect(calls[0]!.body).toMatchObject({ query: { limit: '20', offset: '0' } })
    expect(screen.getByText(/sur 45/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Précédent' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Suivant' }))
    expect(screen.getByTestId('location')).toHaveTextContent('offset=20')
    await vi.waitFor(() => expect(calls.at(-1)!.body).toMatchObject({ query: { limit: '20', offset: '20' } }))
  })

  it('offset : Suivant désactivé sur la dernière page (total connu)', async () => {
    mockFetch(() => res({ count: 45, results: rows(5) }))
    setup({ style: 'offset', limit: 'limit', offset: 'offset' }, { total: '$.count' })('/p/p/l?offset=40')
    await screen.findByText('p0')
    expect(screen.getByRole('button', { name: 'Suivant' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Précédent' })).toBeEnabled()
  })

  it('page : envoie le numéro de page', async () => {
    const { calls } = mockFetch(() => res({ results: rows(20) }))
    setup({ style: 'page', page: 'page', perPage: 'per_page' })('/p/p/l?page=2')
    await screen.findByText('p0')
    expect(calls[0]!.body).toMatchObject({ query: { page: '2', per_page: '20' } })
    fireEvent.click(screen.getByRole('button', { name: 'Précédent' }))
    expect(screen.getByTestId('location')).toHaveTextContent('page=1')
  })

  it('curseur : Suivant utilise nextCursor, Précédent revient en arrière', async () => {
    const { calls } = mockFetch((call) => {
      const q = (call.body as { query?: { after?: string } }).query
      return res(q?.after === 'c2' ? { results: rows(2), next: null } : { results: rows(3), next: 'c2' })
    })
    setup({ style: 'cursor', cursor: 'after', nextCursor: '$.next' })('/p/p/l')
    await screen.findByText('p2')
    expect(screen.getByRole('button', { name: 'Précédent' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Suivant' }))
    await vi.waitFor(() => expect(calls.at(-1)!.body).toMatchObject({ query: { after: 'c2' } }))
    await vi.waitFor(() => expect(screen.getByRole('button', { name: 'Suivant' })).toBeDisabled())
    fireEvent.click(screen.getByRole('button', { name: 'Précédent' }))
    expect(screen.getByTestId('location')).not.toHaveTextContent('cursor')
  })

  it('nextUrl : Suivant actif seulement si l’URL correspond à l’opération', async () => {
    const { calls } = mockFetch(() => res({ next: 'https://pokeapi.co/api/v2/pokemon/?offset=20&limit=20', results: rows(2) }))
    setup({ style: 'nextUrl', next: '$.next' })('/p/p/l')
    await screen.findByText('p0')
    fireEvent.click(screen.getByRole('button', { name: 'Suivant' }))
    await vi.waitFor(() => expect(calls.at(-1)!.body).toMatchObject({ query: { offset: '20', limit: '20' } }))
  })

  it('nextUrl d’un autre hôte → Suivant désactivé', async () => {
    mockFetch(() => res({ next: 'https://evil.example/api/v2/pokemon/?offset=20', results: rows(2) }))
    setup({ style: 'nextUrl', next: '$.next' })('/p/p/l')
    await screen.findByText('p0')
    expect(screen.getByRole('button', { name: 'Suivant' })).toBeDisabled()
  })
})

describe('pagination page sans total ni perPage', () => {
  it('Suivant actif tant que la page renvoie des lignes', async () => {
    mockFetch(() => res({ results: rows(3) }))
    setup({ style: 'page', page: 'page' })('/p/p/l')
    await screen.findByText('p0')
    expect(screen.getByRole('button', { name: 'Suivant' })).toBeEnabled()
    fireEvent.click(screen.getByRole('button', { name: 'Suivant' }))
    expect(screen.getByTestId('location')).toHaveTextContent('page=2')
  })

  it('page vide → Suivant désactivé', async () => {
    mockFetch(() => res({ results: [] }))
    setup({ style: 'page', page: 'page' })('/p/p/l?page=3')
    await screen.findByText('Aucun élément.')
    expect(screen.getByRole('button', { name: 'Suivant' })).toBeDisabled()
  })
})
