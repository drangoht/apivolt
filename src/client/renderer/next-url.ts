function trimSlash(path: string): string {
  return path.length > 1 ? path.replace(/\/+$/, '') : path
}

/**
 * Décompose l'URL « page suivante » renvoyée par une API en paramètres de requête, sans jamais la suivre telle
 * quelle : elle doit viser le même hôte (schéma, nom et port) que `baseUrl` et exactement le chemin de l'opération
 * (`{param}` accepte un segment). Sinon `null` : le relais ne reçoit jamais d'URL libre.
 */
export function nextUrlToQuery(nextUrl: string, baseUrl: string, operationPath: string): Record<string, string> | null {
  let base: URL
  let next: URL
  try {
    base = new URL(baseUrl)
    next = new URL(nextUrl, base)
  } catch {
    return null
  }
  if (next.origin !== base.origin) return null
  const expected = trimSlash(base.pathname.replace(/\/+$/, '') + operationPath)
  const pattern = new RegExp(
    `^${expected
      .split(/\{[^}/]+\}/)
      .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join('[^/]+')}$`,
  )
  if (!pattern.test(trimSlash(next.pathname))) return null
  const query: Record<string, string> = {}
  for (const [key, value] of next.searchParams) query[key] = value
  return query
}
