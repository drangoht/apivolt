import { ApiError } from './api.js'

const PROVIDER_HINT = 'Vérifiez le nom du modèle, la clé d’API et l’adresse du fournisseur.'

/**
 * Erreur du fournisseur du modèle (502) : message du serveur, plus le conseil générique quand le message n'en porte
 * pas déjà un (contexte trop petit et délai dépassé expliquent eux-mêmes quoi régler).
 */
export function providerErrorLines(message: string): string[] {
  return /HTTP \d+|injoignable|Réponse vide/.test(message) ? [message, PROVIDER_HINT] : [message]
}

/** Lignes lisibles d'une erreur : détails fournis par le serveur, sinon message découpé sur « ; ». */
export function errorLines(error: unknown): string[] {
  if (error instanceof ApiError) {
    if (error.details && error.details.length > 0) return error.details
    return error.message.split(' ; ').filter((line) => line.trim() !== '')
  }
  if (error instanceof Error) return [error.message]
  return ['Erreur inconnue.']
}
