import type { ApivoltConfig, Page } from '../../shared/config-schema.js'

const PREFIXES: Partial<Record<Page['type'], string>> = { detail: 'Détail : ', form: 'Formulaire : ' }

/** Dernier segment « parlant » du chemin de l'opération (ni paramètre `{id}`, ni version `v2`, ni `api`). */
function operationName(operation: string): string | undefined {
  const path = operation.slice(operation.indexOf(' ') + 1)
  const segments = path.split('/').filter((s) => s !== '' && !s.startsWith('{') && !/^v\d+$/i.test(s) && s !== 'api')
  const last = segments.at(-1)
  return last?.replace(/[-_]+/g, ' ')
}

/**
 * Titre lisible d'une page : libellé de navigation, sinon libellé propre (action), sinon dérivé de l'opération.
 * Jamais l'identifiant brut de la page.
 */
export function pageTitle(config: ApivoltConfig, page: Page): string {
  const nav = config.navigation.find((n) => n.page === page.id)?.label
  if (nav) return nav
  if (page.type === 'action' && page.label) return page.label
  const name = operationName(page.operation)
  if (!name) return 'Page'
  return `${PREFIXES[page.type] ?? ''}${name}`
}
