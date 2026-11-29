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

  describe('Depuis une URL', () => {
    async function openUrlTab() {
      fireEvent.click(await screen.findByRole('tab', { name: 'Depuis une URL' }))
    }

    it('URL seule → POST from-url sans nom, puis ouverture du projet', async () => {
      const { calls } = mockFetch((call) => {
        if (call.method === 'POST') return [201, { id: 'petstore' }]
        if (call.url === '/api/projects') return [200, []]
        if (call.url === '/api/mode') return [200, { mode: 'local' }]
        return [404, { error: 'Projet introuvable.' }]
      })
      renderWithProviders(<App />)
      await openUrlTab()
      fireEvent.change(await screen.findByLabelText('URL de la spec'), {
        target: { value: ' https://petstore3.swagger.io/api/v3/openapi.json ' },
      })
      fireEvent.click(screen.getByRole('button', { name: 'Importer' }))
      await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/p/petstore'))
      const post = calls.find((c) => c.method === 'POST')
      expect(post?.url).toBe('/api/projects/from-url')
      expect(post?.body).toEqual({ url: 'https://petstore3.swagger.io/api/v3/openapi.json' })
    })

    it('nom choisi envoyé ; échec du serveur → message affiché', async () => {
      const { calls } = mockFetch((call) => {
        if (call.method === 'POST') return [502, { error: 'Le serveur a répondu 404 pour cette adresse.' }]
        return call.url === '/api/projects' ? [200, []] : [200, { mode: 'local' }]
      })
      renderWithProviders(<App />)
      await openUrlTab()
      fireEvent.change(await screen.findByLabelText('URL de la spec'), { target: { value: 'https://a.example/spec.yaml' } })
      fireEvent.change(screen.getByLabelText('Nom du projet'), { target: { value: 'Mon API' } })
      fireEvent.click(screen.getByRole('button', { name: 'Importer' }))
      expect(await screen.findByText('Le serveur a répondu 404 pour cette adresse.')).toBeInTheDocument()
      expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ url: 'https://a.example/spec.yaml', name: 'Mon API' })
    })

    it('URL invalide → message local, aucun appel', async () => {
      const { calls } = mockFetch((call) => (call.url === '/api/projects' ? [200, []] : [200, { mode: 'local' }]))
      renderWithProviders(<App />)
      await openUrlTab()
      fireEvent.change(await screen.findByLabelText('URL de la spec'), { target: { value: 'file:///etc/passwd' } })
      fireEvent.click(screen.getByRole('button', { name: 'Importer' }))
      expect(await screen.findByText(/adresse http ou https/)).toBeInTheDocument()
      expect(calls.some((c) => c.method === 'POST')).toBe(false)
    })
  })

  describe('Depuis une documentation', () => {
    async function openDocsTab() {
      fireEvent.click(await screen.findByRole('tab', { name: 'Depuis une documentation' }))
    }

    it('modèle indisponible → aide de configuration, pas de formulaire', async () => {
      mockFetch((call) => {
        if (call.url === '/api/llm/status') return [200, { available: false }]
        return call.url === '/api/projects' ? [200, []] : [200, { mode: 'local' }]
      })
      renderWithProviders(<App />)
      await openDocsTab()
      expect(await screen.findByText(/settings\.json/)).toBeInTheDocument()
      expect(screen.getByText(/La spec depuis une documentation a besoin/)).toBeInTheDocument()
      expect(screen.queryByLabelText('URL de la documentation')).toBeNull()
    })

    it('URL + nom → POST from-docs puis ouverture du projet', async () => {
      const { calls } = mockFetch((call) => {
        if (call.url === '/api/llm/status') return [200, { available: true }]
        if (call.method === 'POST') return [201, { id: 'docs-api' }]
        if (call.url === '/api/projects') return [200, []]
        if (call.url === '/api/mode') return [200, { mode: 'local' }]
        return [404, { error: 'Projet introuvable.' }]
      })
      renderWithProviders(<App />)
      await openDocsTab()
      fireEvent.change(await screen.findByLabelText('URL de la documentation'), {
        target: { value: 'https://docs.example.com/api/' },
      })
      fireEvent.change(screen.getByLabelText('Nom du projet'), { target: { value: 'Docs API' } })
      fireEvent.click(screen.getByRole('button', { name: 'Générer la spec' }))
      await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/p/docs-api'))
      const post = calls.find((c) => c.method === 'POST')
      expect(post?.url).toBe('/api/projects/from-docs')
      expect(post?.body).toEqual({ url: 'https://docs.example.com/api/', name: 'Docs API' })
    })

    it('avertissement d’origine → affiché avant l’ouverture du projet, qui attend un clic', async () => {
      const warning = 'Les appels et identifiants iront à https://api.autre.example, pas à https://docs.example.com.'
      mockFetch((call) => {
        if (call.url === '/api/llm/status') return [200, { available: true }]
        if (call.method === 'POST') return [201, { id: 'docs-api', warning }]
        if (call.url === '/api/projects') return [200, []]
        if (call.url === '/api/mode') return [200, { mode: 'local' }]
        return [404, { error: 'Projet introuvable.' }]
      })
      renderWithProviders(<App />)
      await openDocsTab()
      fireEvent.change(await screen.findByLabelText('URL de la documentation'), {
        target: { value: 'https://docs.example.com/api/' },
      })
      fireEvent.click(screen.getByRole('button', { name: 'Générer la spec' }))
      expect(await screen.findByText(warning)).toBeInTheDocument()
      expect(screen.getByTestId('location')).not.toHaveTextContent('/p/docs-api')
      fireEvent.click(screen.getByRole('button', { name: 'Ouvrir le projet' }))
      await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/p/docs-api'))
    })

    it('nom par défaut tiré de l’hôte ; échec 422 → message et détails', async () => {
      const { calls } = mockFetch((call) => {
        if (call.url === '/api/llm/status') return [200, { available: true }]
        if (call.method === 'POST') return [422, { error: 'Le modèle n’a pas produit de spécification OpenAPI valide.', details: ['paths vide'] }]
        return call.url === '/api/projects' ? [200, []] : [200, { mode: 'local' }]
      })
      renderWithProviders(<App />)
      await openDocsTab()
      fireEvent.change(await screen.findByLabelText('URL de la documentation'), {
        target: { value: 'https://docs.example.com/api/' },
      })
      fireEvent.click(screen.getByRole('button', { name: 'Générer la spec' }))
      expect(await screen.findByText('Le modèle n’a pas produit de spécification OpenAPI valide.')).toBeInTheDocument()
      expect(screen.getByText('paths vide')).toBeInTheDocument()
      expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ url: 'https://docs.example.com/api/', name: 'docs.example.com' })
    })

    it('URL invalide → message local, aucun appel', async () => {
      const { calls } = mockFetch((call) => {
        if (call.url === '/api/llm/status') return [200, { available: true }]
        return call.url === '/api/projects' ? [200, []] : [200, { mode: 'local' }]
      })
      renderWithProviders(<App />)
      await openDocsTab()
      fireEvent.change(await screen.findByLabelText('URL de la documentation'), { target: { value: 'ftp://x' } })
      fireEvent.click(screen.getByRole('button', { name: 'Générer la spec' }))
      expect(await screen.findByText(/adresse http ou https/)).toBeInTheDocument()
      expect(calls.some((c) => c.method === 'POST')).toBe(false)
    })

    it('Annuler interrompt la requête', async () => {
      let signal: AbortSignal | undefined
      const mock = mockFetch(() => [200, {}])
      mock.fn.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input.toString()
        const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status })
        if (url === '/api/llm/status') return json(200, { available: true })
        if (url === '/api/projects') return json(200, [])
        if (url === '/api/mode') return json(200, { mode: 'local' })
        signal = init?.signal ?? undefined
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('annulé', 'AbortError')))
        })
      })
      renderWithProviders(<App />)
      await openDocsTab()
      fireEvent.change(await screen.findByLabelText('URL de la documentation'), {
        target: { value: 'https://docs.example.com/api/' },
      })
      fireEvent.click(screen.getByRole('button', { name: 'Générer la spec' }))
      fireEvent.click(await screen.findByRole('button', { name: 'Annuler' }))
      expect(signal?.aborted).toBe(true)
      expect(await screen.findByRole('button', { name: 'Générer la spec' })).toBeEnabled()
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })
  })

  it('mode démo → pas de formulaire d’import', async () => {
    mockFetch((call) => (call.url === '/api/projects' ? [200, []] : [200, { mode: 'demo' }]))
    renderWithProviders(<App />)
    await screen.findByText(/Aucun projet/)
    await waitFor(() => expect(screen.queryByLabelText('Fichier')).toBeNull())
  })
})
