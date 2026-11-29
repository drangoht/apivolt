import { isDeepStrictEqual } from 'node:util'
import type { ApivoltConfig } from '../../shared/config-schema.js'

export type SensitiveField = 'api' | 'auth'

/**
 * Champs sensibles (`api` : hôte et variables de serveur ; `auth` : type d'authentification) qui diffèrent entre deux
 * configs. Config courante absente ou illisible : tout est considéré comme changé.
 */
export function sensitiveChanges(next: ApivoltConfig, current: ApivoltConfig | undefined): SensitiveField[] {
  if (current === undefined) return ['api', 'auth']
  const changed: SensitiveField[] = []
  if (!isDeepStrictEqual(next.api, current.api)) changed.push('api')
  if (!isDeepStrictEqual(next.auth, current.auth)) changed.push('auth')
  return changed
}
