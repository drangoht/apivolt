import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { App } from '../../src/client/App.js'
import { mockFetch, renderWithProviders } from './helpers.js'

afterEach(() => vi.unstubAllGlobals())

async function chooseFile(content: string, name: string) {
  const file = new File([content], name, { type: 'application/yaml' })
  fireEvent.change(await screen.findByLabelText('Fichier'), { target: { files: [file] } })
}

describe('ProjectsPage', () => {
  it('liste les projets, y compris ceux en erreur', async () => {
    mockFetch((call) =>
      call.url === '/api/projects'
        ? [200, [{ id: 'pokeapi', name: 'PokeAPI' }, { id: 'casse', name: 'casse', error: 'Projet illisible ou incomplet.' }]]
        : [200, { mode: 'local' }],
    )
    renderWithProviders(<App />)
    expect(await screen.findByText('PokeAPI')).toBeInTheDocument()
    expect(screen.getByText('Projet illisible ou incomplet.')).toBeInTheDocument()
  })

  it('import refusé → message du serveur affiché', async () => {
    mockFetch((call) => {
      if (call.method === 'POST') return [400, { error: 'Spec invalide : champ openapi manquant.' }]
      return call.url === '/api/projects' ? [200, []] : [200, { mode: 'local' }]
    })
    renderWithProviders(<App />)
    await chooseFile('pas: une spec', 'spec.yml')
    fireEvent.click(screen.getByRole('button', { name: 'Importer' }))
    expect(await screen.findByText('Spec invalide : champ openapi manquant.')).toBeInTheDocument()
  })

  it('import réussi → nom tiré du fichier et ouverture du projet', async () => {
    const { calls } = mockFetch((call) => {
      if (call.method === 'POST') return [201, { id: 'pokeapi' }]
      if (call.url === '/api/projects') return [200, []]
      if (call.url === '/api/mode') return [200, { mode: 'local' }]
      return [404, { error: 'Projet introuvable.' }]
    })
    renderWithProviders(<App />)
    await chooseFile('openapi: 3.0.0', 'pokeapi.yml')
    fireEvent.click(screen.getByRole('button', { name: 'Importer' }))
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/p/pokeapi'))
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ name: 'pokeapi', spec: 'openapi: 3.0.0' })
  })

  it('mode démo → pas de formulaire d’import', async () => {
    mockFetch((call) => (call.url === '/api/projects' ? [200, []] : [200, { mode: 'demo' }]))
    renderWithProviders(<App />)
    await screen.findByText(/Aucun projet/)
    await waitFor(() => expect(screen.queryByLabelText('Fichier')).toBeNull())
  })
})
