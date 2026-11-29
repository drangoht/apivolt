import { describe, expect, it } from 'vitest'
import { providerErrorLines } from '../../src/client/errors.js'

const HINT = 'Vérifiez le nom du modèle, la clé d’API et l’adresse du fournisseur.'

describe('providerErrorLines', () => {
  it.each([
    'Appel au modèle impossible (HTTP 401).',
    'Appel au modèle impossible (fournisseur injoignable).',
    'Réponse vide du modèle.',
  ])('erreur sans conseil propre → conseil générique ajouté : %s', (message) => {
    expect(providerErrorLines(message)).toEqual([message, HINT])
  })

  it.each([
    'Le contexte du modèle est trop petit pour cette demande (spec, configuration et consignes). Augmentez…',
    'Appel au modèle impossible (délai de 120 s dépassé). Un modèle local lent peut demander un délai plus long…',
  ])('message qui dit déjà quoi régler → seul : %s', (message) => {
    expect(providerErrorLines(message)).toEqual([message])
  })
})
