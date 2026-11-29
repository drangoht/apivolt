import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { FieldValue } from '../../src/client/renderer/FieldValue.js'

describe('FieldValue', () => {
  it('link : javascript: rendu en texte, sans lien', () => {
    const { container } = render(<FieldValue value="javascript:alert(1)" format="link" />)
    expect(container.querySelector('a')).toBeNull()
    expect(screen.getByText('javascript:alert(1)')).toBeInTheDocument()
  })

  it('image : javascript: rendu en texte, sans image', () => {
    const { container } = render(<FieldValue value="javascript:alert(1)" format="image" />)
    expect(container.querySelector('img')).toBeNull()
    expect(screen.getByText('javascript:alert(1)')).toBeInTheDocument()
  })

  it('link http(s) : lien externe avec rel="noopener noreferrer"', () => {
    render(<FieldValue value="https://pokeapi.co/api/v2/pokemon/1/" format="link" />)
    const link = screen.getByRole('link')
    expect(link).toHaveAttribute('href', 'https://pokeapi.co/api/v2/pokemon/1/')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    expect(link).toHaveAttribute('target', '_blank')
  })

  it('image http(s) : balise img', () => {
    render(<FieldValue value="https://example.com/a.png" format="image" />)
    expect(screen.getByRole('img')).toHaveAttribute('src', 'https://example.com/a.png')
  })

  it('image data: ou chemin relatif : texte', () => {
    const { container } = render(<FieldValue value="data:image/png;base64,AAAA" format="image" />)
    expect(container.querySelector('img')).toBeNull()
  })

  it('chaîne contenant <script> affichée littéralement (text, code, json)', () => {
    const evil = '<script>alert(1)</script><b>gras</b>'
    for (const format of ['text', 'code', 'badge'] as const) {
      const { container, unmount } = render(<FieldValue value={evil} format={format} />)
      expect(container.querySelector('script')).toBeNull()
      expect(container.querySelector('b')).toBeNull()
      expect(container).toHaveTextContent(evil)
      unmount()
    }
    const { container } = render(<FieldValue value={{ html: evil }} format="json" />)
    expect(container.querySelector('script')).toBeNull()
    expect(container.querySelector('pre')).toHaveTextContent('"html": "<script>alert(1)</script><b>gras</b>"')
  })

  it('boolean : Oui / Non', () => {
    const { rerender } = render(<FieldValue value={true} format="boolean" />)
    expect(screen.getByText('Oui')).toBeInTheDocument()
    rerender(<FieldValue value={false} format="boolean" />)
    expect(screen.getByText('Non')).toBeInTheDocument()
  })

  it('number : format fr-FR', () => {
    // Espaces insécables fines du format français : comparaison exacte du texte, sans normalisation.
    const { container } = render(<FieldValue value={1234567.5} format="number" />)
    expect(container.textContent).toBe(new Intl.NumberFormat('fr-FR').format(1234567.5))
  })

  it('date : format fr-FR, valeur invalide rendue telle quelle', () => {
    const { rerender } = render(<FieldValue value="2024-03-05" format="date" />)
    expect(screen.getByText(/2024/)).toHaveTextContent(/mars/)
    rerender(<FieldValue value="pas une date" format="date" />)
    expect(screen.getByText('pas une date')).toBeInTheDocument()
  })

  it('badge : couleur connue → classe de la palette, couleur inconnue → gris, jamais de style injecté', () => {
    const { rerender } = render(<FieldValue value="actif" format="badge" badgeColors={{ actif: 'green' }} />)
    const badge = screen.getByText('actif')
    expect(badge.className).toContain('bg-green-100')
    expect(badge).not.toHaveAttribute('style')
    rerender(<FieldValue value="actif" format="badge" badgeColors={{ actif: 'red; background:url(x)' }} />)
    const other = screen.getByText('actif')
    expect(other.className).toContain('bg-gray-100')
    expect(other.className).not.toContain('url')
  })

  it('valeur absente : tiret', () => {
    render(<FieldValue value={undefined} format="text" />)
    expect(screen.getByText('—')).toBeInTheDocument()
  })
})
