import { z } from 'zod'

// Partagé client/serveur : aucune dépendance Node ici.

/**
 * Ce que le navigateur envoie au relais. Jamais d'URL, jamais d'en-têtes : le serveur construit la requête depuis
 * `api.baseUrl` et l'opération déclarée dans la spec du projet.
 */
export const RelayInputSchema = z.strictObject({
  projectId: z.string().min(1).max(200),
  operation: z.string().regex(/^(GET|POST|PUT|PATCH|DELETE) \/\S*$/, {
    message: 'attendu : "MÉTHODE /chemin" (GET, POST, PUT, PATCH, DELETE)',
  }),
  pathParams: z.record(z.string(), z.string()).optional(),
  query: z.record(z.string(), z.union([z.string(), z.array(z.string())])).optional(),
  body: z.unknown().optional(),
  /** Bearer : le jeton ; basic : `utilisateur:mot de passe` ; apiKey : la clé. Jamais journalisé. */
  credential: z.string().optional(),
})
export type RelayInput = z.infer<typeof RelayInputSchema>

export type RelayErrorCode = 'TOO_LARGE' | 'TIMEOUT' | 'FORBIDDEN_HOST' | 'NETWORK'

export type RelayError = { error: RelayErrorCode; message: string }

export type RelayResponse = {
  status: number
  contentType: string
  /** JSON parsé si la réponse est en JSON, sinon texte. */
  body: unknown
  truncated: false
  /** Valeur de l'en-tête `location` d'une redirection (3xx), renvoyée comme donnée et jamais suivie. */
  location?: string
}

export type RelayResult = RelayResponse | RelayError

export function isRelayError(result: RelayResult): result is RelayError {
  return 'error' in result
}
