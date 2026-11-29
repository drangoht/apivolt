import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { CredentialForm } from '../../src/client/components/CredentialForm.js'

/** Paragraphe qui annonce la destination de l'identifiant. */
function destination(): HTMLElement {
  return screen.getByText((_, element) => element?.tagName === 'P' && /^Cet identifiant sera envoyé à/.test(element.textContent ?? ''))
}

describe('CredentialForm', () => {
  it('indique l’origine à laquelle l’identifiant sera envoyé', () => {
    render(<CredentialForm auth={{ type: 'bearer' }} baseUrl="https://api.example.com/v2/" onSubmit={vi.fn()} />)
    expect(destination()).toHaveTextContent('Cet identifiant sera envoyé à https://api.example.com.')
  })

  it('adresse illisible (variables de serveur) : affichée telle quelle', () => {
    render(<CredentialForm auth={{ type: 'bearer' }} baseUrl="https://{region}.api.example" onSubmit={vi.fn()} />)
    expect(destination()).toHaveTextContent('Cet identifiant sera envoyé à https://{region}.api.example.')
  })
})
