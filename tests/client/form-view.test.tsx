import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ProjectProvider } from '../../src/client/project-context.js'
import { FormView } from '../../src/client/renderer/FormView.js'
import type { ApivoltConfig, FormPage } from '../../src/shared/config-schema.js'
import { mockFetch, renderWithProviders } from './helpers.js'

const page: FormPage = {
  id: 'post-pets',
  type: 'form',
  operation: 'POST /pets',
  fields: [
    { name: 'name', label: 'Nom', input: 'text', required: true },
    { name: 'age', label: 'Âge', input: 'number', required: false },
    { name: 'kind', label: 'Espèce', input: 'select', required: false, options: ['chat', 'chien'] },
    { name: 'vaccinated', label: 'Vacciné', input: 'checkbox', required: false },
    { name: 'note', label: 'Note', input: 'textarea', required: false },
  ],
}

const config: ApivoltConfig = {
  version: 1,
  name: 'Pets',
  api: { baseUrl: 'https://api.example.com' },
  auth: { type: 'none' },
  navigation: [],
  pages: [page],
}

function renderForm(p: FormPage = page, route = '/p/pets/post-pets') {
  return renderWithProviders(
    <ProjectProvider value={{ projectId: 'pets', config, credential: undefined }}>
      <FormView page={p} />
    </ProjectProvider>,
    { route },
  )
}

afterEach(() => vi.unstubAllGlobals())

describe('FormView', () => {
  it('champ obligatoire vide → aucun envoi et message', () => {
    const { calls } = mockFetch(() => [200, {}])
    renderForm()
    fireEvent.click(screen.getByRole('button', { name: 'Envoyer' }))
    expect(calls).toHaveLength(0)
    expect(screen.getByText(/Nom.*obligatoire/)).toBeInTheDocument()
  })

  it('envoi : corps typé, champs facultatifs vides omis, succès affiché', async () => {
    const { calls } = mockFetch(() => [
      200,
      { status: 201, contentType: 'application/json', body: { id: 7 }, truncated: false },
    ])
    renderForm()
    fireEvent.change(screen.getByLabelText(/Nom/), { target: { value: 'Félix' } })
    fireEvent.change(screen.getByLabelText(/Âge/), { target: { value: '3' } })
    fireEvent.click(screen.getByLabelText(/Vacciné/))
    fireEvent.click(screen.getByRole('button', { name: 'Envoyer' }))
    expect(await screen.findByText(/Envoyé avec succès/)).toBeInTheDocument()
    expect(calls).toHaveLength(1)
    expect(calls[0]!.url).toBe('/api/relay')
    expect(calls[0]!.body).toEqual({
      projectId: 'pets',
      operation: 'POST /pets',
      body: { name: 'Félix', age: 3, vaccinated: true },
    })
  })

  it('erreur de l’API cible → message avec le statut', async () => {
    mockFetch(() => [200, { status: 422, contentType: 'application/json', body: { detail: 'Nom invalide' }, truncated: false }])
    renderForm()
    fireEvent.change(screen.getByLabelText(/Nom/), { target: { value: 'x' } })
    fireEvent.click(screen.getByRole('button', { name: 'Envoyer' }))
    const alert = await screen.findByRole('alert')
    await waitFor(() => expect(alert).toHaveTextContent('422'))
    expect(screen.queryByText(/Envoyé avec succès/)).toBeNull()
  })

  it('paramètre de chemin (PUT /pets/{id}) lu dans l’URL et envoyé en pathParams', async () => {
    const { calls } = mockFetch(() => [200, { status: 200, contentType: 'application/json', body: {}, truncated: false }])
    renderForm({ ...page, operation: 'PUT /pets/{id}' }, '/p/pets/post-pets?id=42')
    fireEvent.change(screen.getByLabelText(/Nom/), { target: { value: 'Rex' } })
    fireEvent.click(screen.getByRole('button', { name: 'Envoyer' }))
    await screen.findByText(/Envoyé avec succès/)
    expect(calls[0]!.body).toEqual({
      projectId: 'pets',
      operation: 'PUT /pets/{id}',
      pathParams: { id: '42' },
      body: { name: 'Rex' },
    })
  })
})

describe('FormView cases à cocher', () => {
  it('facultative décochée → omise ; obligatoire décochée → false', async () => {
    const { calls } = mockFetch(() => [200, { status: 200, contentType: 'application/json', body: {}, truncated: false }])
    renderForm({
      ...page,
      fields: [
        { name: 'opt', label: 'Option', input: 'checkbox', required: false },
        { name: 'req', label: 'Requis', input: 'checkbox', required: true },
      ],
    })
    fireEvent.click(screen.getByRole('button', { name: 'Envoyer' }))
    await screen.findByText(/Envoyé avec succès/)
    expect((calls[0]!.body as { body: unknown }).body).toEqual({ req: false })
  })
})
