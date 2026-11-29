import { fireEvent, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HistoryPanel } from '../../src/client/pages/HistoryPanel.js'
import { RetouchPanel } from '../../src/client/pages/RetouchPanel.js'
import { ProjectProvider } from '../../src/client/project-context.js'
import type { ApivoltConfig } from '../../src/shared/config-schema.js'
import { mockFetch, renderWithProviders, type FetchCall } from './helpers.js'

const config: ApivoltConfig = {
  version: 1,
  name: 'API',
  api: { baseUrl: 'https://api.example.com' },
  auth: { type: 'none' },
  navigation: [{ page: 'items', label: 'Éléments' }],
  pages: [
    {
      id: 'items',
      type: 'list',
      operation: 'GET /items',
      items: '$',
      columns: [
        { field: '$.id', label: 'Id', format: 'text' },
        { field: '$.name', label: 'Nom', format: 'text' },
      ],
    },
  ],
}

const proposal: ApivoltConfig = structuredClone(config)
if (proposal.pages[0]?.type === 'list') {
  proposal.pages[0].columns = [{ field: '$.fullName', label: 'Nom complet', format: 'text' }]
}

const relayOk = { status: 200, contentType: 'application/json', body: [{ id: 1, name: 'premier' }], truncated: false }

type Handler = (call: FetchCall) => [number, unknown] | undefined

function setup(extra: Handler = () => undefined, onClose = () => {}, page?: string) {
  const mock = mockFetch((call) => {
    const custom = extra(call)
    if (custom) return custom
    if (call.url === '/api/llm/status') return [200, { available: true, model: 'm' }]
    if (call.url === '/api/relay') return [200, relayOk]
    return [200, { ok: true }]
  })
  const result = renderWithProviders(
    <ProjectProvider value={{ projectId: 'p', config, credential: undefined }}>
      <RetouchPanel projectId="p" config={config} {...(page ? { page } : {})} onClose={onClose} />
    </ProjectProvider>,
  )
  return { ...mock, ...result }
}

async function propose(text = 'renomme la colonne') {
  fireEvent.change(await screen.findByLabelText('Instruction'), { target: { value: text } })
  fireEvent.click(screen.getByRole('button', { name: 'Proposer' }))
}

beforeEach(() => localStorage.clear())
afterEach(() => vi.unstubAllGlobals())

describe('RetouchPanel', () => {
  it('affiche la proposition (diff + aperçu) sans rien enregistrer', async () => {
    const { calls } = setup((c) => (c.url.endsWith('/retouch') ? [200, { config: proposal }] : undefined), undefined, 'items')
    await propose()
    expect(await screen.findByText('Colonne retirée : « Id »')).toBeInTheDocument()
    expect(screen.getByText('Colonne ajoutée : « Nom complet »')).toBeInTheDocument()
    expect(await screen.findByText('Nom complet')).toBeInTheDocument()
    const retouch = calls.find((c) => c.url === '/api/projects/p/retouch')!
    expect(retouch.body).toEqual({ instruction: 'renomme la colonne', page: 'items' })
    expect(calls.some((c) => c.method === 'PUT')).toBe(false)
  })

  it('Appliquer : PUT de la config proposée puis fermeture', async () => {
    const onClose = vi.fn()
    const { calls } = setup((c) => (c.url.endsWith('/retouch') ? [200, { config: proposal }] : undefined), onClose)
    await propose()
    fireEvent.click(await screen.findByRole('button', { name: 'Appliquer' }))
    await vi.waitFor(() => expect(onClose).toHaveBeenCalled())
    const put = calls.find((c) => c.method === 'PUT')!
    expect(put.url).toBe('/api/projects/p/config')
    expect(put.body).toEqual(proposal)
  })

  it('Refuser : aucun PUT, retour à la saisie', async () => {
    const { calls } = setup((c) => (c.url.endsWith('/retouch') ? [200, { config: proposal }] : undefined))
    await propose()
    fireEvent.click(await screen.findByRole('button', { name: 'Refuser' }))
    expect(await screen.findByLabelText('Instruction')).toBeInTheDocument()
    expect(calls.some((c) => c.method === 'PUT')).toBe(false)
  })

  it('422 : détails listés', async () => {
    setup((c) => (c.url.endsWith('/retouch') ? [422, { error: 'Pas de configuration valide.', details: ['pages.0 : trop court', 'navigation : vide'] }] : undefined))
    await propose()
    const alert = await screen.findByRole('alert')
    expect(within(alert).getByText('pages.0 : trop court')).toBeInTheDocument()
    expect(within(alert).getByText('navigation : vide')).toBeInTheDocument()
  })

  it('504 et 502 : messages distincts', async () => {
    setup((c) => (c.url.endsWith('/retouch') ? [504, { error: 'Délai dépassé' }] : undefined))
    await propose()
    expect(await screen.findByRole('alert')).toHaveTextContent('trop de temps')
  })

  it('502 : erreur du fournisseur', async () => {
    setup((c) => (c.url.endsWith('/retouch') ? [502, { error: 'Fournisseur en panne' }] : undefined))
    await propose()
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('fournisseur')
    expect(alert).toHaveTextContent('Fournisseur en panne')
  })

  it('503 : explication de la configuration du modèle', async () => {
    setup((c) => (c.url.endsWith('/retouch') ? [503, { error: 'Aucun modèle configuré' }] : undefined))
    await propose()
    expect(await screen.findByText(/settings\.json/)).toBeInTheDocument()
  })

  it('LLM indisponible : saisie remplacée par l’explication', async () => {
    setup((c) => (c.url === '/api/llm/status' ? [200, { available: false }] : undefined))
    expect(await screen.findByText(/~\/\.apivolt\/settings\.json/)).toBeInTheDocument()
    expect(screen.getByText(/APIVOLT_LLM_MODEL/)).toBeInTheDocument()
    expect(screen.getByText(/APIVOLT_LLM_API_KEY/)).toBeInTheDocument()
    expect(screen.getByText(/APIVOLT_LLM_BASE_URL/)).toBeInTheDocument()
    expect(screen.queryByLabelText('Instruction')).not.toBeInTheDocument()
  })

  it('mode démo (404 sur le statut) : indisponible', async () => {
    setup((c) => (c.url === '/api/llm/status' ? [404, { error: 'Introuvable' }] : undefined))
    expect(await screen.findByText(/settings\.json/)).toBeInTheDocument()
  })

  it('Annuler interrompt la requête', async () => {
    let signal: AbortSignal | undefined
    const mock = mockFetch((c) => (c.url === '/api/llm/status' ? [200, { available: true }] : [200, { config: proposal }]))
    mock.fn.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url === '/api/llm/status') return new Response(JSON.stringify({ available: true }), { status: 200 })
      signal = init?.signal ?? undefined
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('annulé', 'AbortError')))
      })
    })
    renderWithProviders(
      <ProjectProvider value={{ projectId: 'p', config, credential: undefined }}>
        <RetouchPanel projectId="p" config={config} onClose={() => {}} />
      </ProjectProvider>,
    )
    await propose()
    fireEvent.click(await screen.findByRole('button', { name: 'Annuler' }))
    expect(signal?.aborted).toBe(true)
    expect(await screen.findByLabelText('Instruction')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})

describe('HistoryPanel', () => {
  const versions = ['2026-11-28T10-20-30.123Z.json', '2026-11-27T08-00-00.000Z.json']

  it('liste les versions avec une date lisible et restaure après confirmation', async () => {
    const onClose = vi.fn()
    const { calls } = mockFetch((c) => (c.url.endsWith('/history') ? [200, { versions }] : [200, { ok: true }]))
    renderWithProviders(<HistoryPanel projectId="p" onClose={onClose} onHostChanged={() => {}} />)
    const buttons = await screen.findAllByRole('button', { name: 'Restaurer' })
    expect(buttons).toHaveLength(2)
    expect(screen.getAllByText(/novembre 2026/)).toHaveLength(2)
    fireEvent.click(buttons[0]!)
    expect(calls.some((c) => c.url.endsWith('/restore'))).toBe(false)
    const dialog = screen.getByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Restaurer' }))
    await vi.waitFor(() => expect(onClose).toHaveBeenCalled())
    const restore = calls.find((c) => c.url === '/api/projects/p/restore')!
    expect(restore.body).toEqual({ version: versions[0] })
  })

  it('version qui change l’hôte : message puis restauration forcée, identifiant oublié', async () => {
    localStorage.setItem('apivolt:cred:p', 'secret')
    const onHostChanged = vi.fn()
    const { fn } = mockFetch((c) => {
      if (c.url.endsWith('/history')) return [200, { versions }]
      const manual = false
      return manual ? [200, { ok: true }] : [400, { error: 'Modifier api ou auth demande une modification manuelle (en-tête X-Apivolt-Manual: 1).' }]
    })
    renderWithProviders(<HistoryPanel projectId="p" onClose={() => {}} onHostChanged={onHostChanged} />)
    fireEvent.click((await screen.findAllByRole('button', { name: 'Restaurer' }))[0]!)
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Restaurer' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('modification manuelle')
    fn.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString()
      const headers = init?.headers as Record<string, string> | undefined
      if (url.endsWith('/restore') && headers?.['X-Apivolt-Manual'] === '1') return new Response('{"ok":true}', { status: 200 })
      return new Response('{"error":"non"}', { status: 400 })
    })
    fireEvent.click(screen.getByRole('button', { name: /Restaurer quand même/ }))
    await vi.waitFor(() => expect(onHostChanged).toHaveBeenCalled())
    expect(localStorage.getItem('apivolt:cred:p')).toBeNull()
  })
})
