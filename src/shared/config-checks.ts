import type { ApivoltConfig } from './config-schema.js'
import { isReadOperation, listOperations, type OpenApiDoc } from './operations.js'

export { listOperations }
export type { OpenApiDoc }

const MAX_PATH_LENGTH = 200

function collectPaths(page: ApivoltConfig['pages'][number]): string[] {
  const paths: string[] = []
  switch (page.type) {
    case 'list':
      paths.push(page.items)
      if (page.total) paths.push(page.total)
      for (const c of page.columns) paths.push(c.field)
      if (page.rowLink) paths.push(...Object.values(page.rowLink.params))
      if (page.sort) paths.push(page.sort.field)
      if (page.pagination?.style === 'cursor') paths.push(page.pagination.nextCursor)
      if (page.pagination?.style === 'nextUrl') paths.push(page.pagination.next)
      break
    case 'detail':
      for (const s of page.sections) for (const f of s.fields) paths.push(f.field)
      break
    default:
      break
  }
  return paths
}

/** Vérifie la cohérence de la config avec la spec ; renvoie un message par problème (vide = cohérent). */
export function checkConfigConsistency(config: ApivoltConfig, spec: OpenApiDoc): string[] {
  const problems: string[] = []
  const operations = new Set(listOperations(spec).map((o) => o.key))
  const seen = new Set<string>()
  const pageIds = new Set<string>()

  for (const page of config.pages) {
    if (seen.has(page.id)) problems.push(`page "${page.id}" : identifiant en double`)
    seen.add(page.id)
    pageIds.add(page.id)
  }

  try {
    const url = new URL(config.api.baseUrl)
    if (url.username || url.password) {
      problems.push('api.baseUrl : ne doit pas contenir d\'identifiants (user:pass@)')
    }
  } catch {
    // URL invalide : déjà signalé par le schéma.
  }

  for (const page of config.pages) {
    if (!operations.has(page.operation)) {
      problems.push(`page "${page.id}" : opération "${page.operation}" absente de la spec`)
    }
    // Une page liste ou détail appelle son opération dès l'affichage : jamais d'écriture déclenchée par une visite.
    if ((page.type === 'list' || page.type === 'detail') && !isReadOperation(page.operation)) {
      problems.push(`page "${page.id}" : une page ${page.type === 'list' ? 'liste' : 'détail'} doit utiliser une opération GET`)
    }
    if (page.type === 'action' && page.operation.startsWith('DELETE ') && !page.confirm) {
      problems.push(`page "${page.id}" : une action DELETE doit avoir confirm: true`)
    }
    if (page.type === 'list' && page.rowLink && !pageIds.has(page.rowLink.page)) {
      problems.push(`page "${page.id}" : rowLink vers la page inexistante "${page.rowLink.page}"`)
    }
    for (const p of collectPaths(page)) {
      if (p.length > MAX_PATH_LENGTH) {
        problems.push(`page "${page.id}" : JSONPath trop long (${p.length} caractères, ${MAX_PATH_LENGTH} maximum)`)
      }
    }
  }

  for (const item of config.navigation) {
    if (!pageIds.has(item.page)) problems.push(`navigation : page inexistante "${item.page}"`)
  }
  return problems
}
