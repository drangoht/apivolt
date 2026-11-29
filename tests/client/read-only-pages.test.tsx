import { screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ProjectProvider } from '../../src/client/project-context.js'
import { DetailView } from '../../src/client/renderer/DetailView.js'
import { ListView } from '../../src/client/renderer/ListView.js'
import type { ApivoltConfig, DetailPage, ListPage } from '../../src/shared/config-schema.js'
import { mockFetch, renderWithProviders } from './helpers.js'

// Une page liste ou détail appelle son opération à l'affichage : elle ne doit jamais déclencher une écriture,
// même si la config (retouche, fichier modifié à la main) la lie à un DELETE ou un POST.
const listPage: ListPage = {
  id: 'items',
  type: 'list',
  operation: 'DELETE /items/{id}',
  items: '$',
  columns: [{ field: '$.name', label: 'Nom', format: 'text' }],
}

const detailPage: DetailPage = {
  id: 'item',
  type: 'detail',
  operation: 'POST /items',
  sections: [],
}

const config: ApivoltConfig = {
  version: 1,
  name: 'x',
  api: { baseUrl: 'https://api.example.com' },
  auth: { type: 'none' },
  navigation: [],
  pages: [listPage, detailPage],
}

function renderPage(ui: ReactNode, route: string) {
  return renderWithProviders(
    <ProjectProvider value={{ projectId: 'p', config, credential: undefined }}>{ui}</ProjectProvider>,
    { route },
  )
}

afterEach(() => vi.unstubAllGlobals())

describe('pages en lecture seule', () => {
  it('ListView liée à une opération non GET : message d’erreur, aucun appel', async () => {
    const { calls } = mockFetch(() => [200, { status: 200, contentType: 'application/json', body: [], truncated: false }])
    renderPage(<ListView page={listPage} />, '/p/p/items?id=1')
    expect(await screen.findByText(/ne peut afficher qu’une opération GET/)).toBeInTheDocument()
    expect(screen.getByText(/DELETE \/items\/\{id\}/)).toBeInTheDocument()
    expect(calls).toHaveLength(0)
  })

  it('DetailView liée à une opération non GET : message d’erreur, aucun appel', async () => {
    const { calls } = mockFetch(() => [200, { status: 200, contentType: 'application/json', body: {}, truncated: false }])
    renderPage(<DetailView page={detailPage} />, '/p/p/item')
    expect(await screen.findByText(/ne peut afficher qu’une opération GET/)).toBeInTheDocument()
    expect(calls).toHaveLength(0)
  })
})
