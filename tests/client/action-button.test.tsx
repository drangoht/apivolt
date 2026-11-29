import { fireEvent, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ProjectProvider } from '../../src/client/project-context.js'
import { ActionButton } from '../../src/client/renderer/ActionButton.js'
import type { ActionPage, ApivoltConfig } from '../../src/shared/config-schema.js'
import { mockFetch, renderWithProviders } from './helpers.js'

function config(page: ActionPage): ApivoltConfig {
  return {
    version: 1,
    name: 'Pets',
    api: { baseUrl: 'https://api.example.com' },
    auth: { type: 'none' },
    navigation: [],
    pages: [page],
  }
}

function renderAction(page: ActionPage, route = '/p/pets/a?id=9') {
  return renderWithProviders(
    <ProjectProvider value={{ projectId: 'pets', config: config(page), credential: undefined }}>
      <ActionButton page={page} />
    </ProjectProvider>,
    { route },
  )
}

const ok = { status: 204, contentType: '', body: '', truncated: false }

afterEach(() => vi.unstubAllGlobals())

describe('ActionButton', () => {
  const del: ActionPage = { id: 'a', type: 'action', operation: 'DELETE /pets/{id}', label: 'Supprimer', confirm: false }

  it('DELETE → boîte de confirmation, annuler n’envoie rien', () => {
    const { calls } = mockFetch(() => [200, ok])
    renderAction(del)
    fireEvent.click(screen.getByRole('button', { name: 'Supprimer' }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Annuler' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(calls).toHaveLength(0)
  })

  it('DELETE confirmé → un appel au relais avec le paramètre de chemin', async () => {
    const { calls } = mockFetch(() => [200, ok])
    renderAction(del)
    fireEvent.click(screen.getByRole('button', { name: 'Supprimer' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirmer' }))
    expect(await screen.findByText(/Action effectuée/)).toBeInTheDocument()
    expect(calls).toHaveLength(1)
    expect(calls[0]!.body).toEqual({ projectId: 'pets', operation: 'DELETE /pets/{id}', pathParams: { id: '9' } })
  })

  it('confirm=true sur un POST → confirmation avant envoi', () => {
    const { calls } = mockFetch(() => [200, ok])
    renderAction({ id: 'a', type: 'action', operation: 'POST /reset', label: 'Réinitialiser', confirm: true })
    fireEvent.click(screen.getByRole('button', { name: 'Réinitialiser' }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(calls).toHaveLength(0)
  })

  it('POST sans confirmation → envoi direct', async () => {
    const { calls } = mockFetch(() => [200, ok])
    renderAction({ id: 'a', type: 'action', operation: 'POST /ping', label: 'Ping', confirm: false })
    fireEvent.click(screen.getByRole('button', { name: 'Ping' }))
    expect(await screen.findByText(/Action effectuée/)).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(calls).toHaveLength(1)
  })

  it('erreur de l’API → message', async () => {
    mockFetch(() => [200, { status: 403, contentType: 'application/json', body: { message: 'interdit' }, truncated: false }])
    renderAction({ id: 'a', type: 'action', operation: 'POST /ping', label: 'Ping', confirm: false })
    fireEvent.click(screen.getByRole('button', { name: 'Ping' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('403')
  })
})
