import { ApiError } from './api.js'

/** Lignes lisibles d'une erreur : détails fournis par le serveur, sinon message découpé sur « ; ». */
export function errorLines(error: unknown): string[] {
  if (error instanceof ApiError) {
    if (error.details && error.details.length > 0) return error.details
    return error.message.split(' ; ').filter((line) => line.trim() !== '')
  }
  if (error instanceof Error) return [error.message]
  return ['Erreur inconnue.']
}
