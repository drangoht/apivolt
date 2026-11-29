/** Noms des paramètres de chemin d'une opération (`GET /pokemon/{id}/` → `['id']`). */
export function pathParamNames(operation: string): string[] {
  const path = operation.slice(operation.indexOf(' ') + 1)
  return [...path.matchAll(/\{([^}/]+)\}/g)].map((m) => m[1]!)
}

/** Valeurs des paramètres de chemin lues dans l'URL du client, et noms de ceux qui manquent. */
export function readPathParams(
  operation: string,
  search: URLSearchParams,
): { values: Record<string, string>; missing: string[] } {
  const values: Record<string, string> = {}
  const missing: string[] = []
  for (const name of pathParamNames(operation)) {
    const value = search.get(name)
    if (value === null || value === '') missing.push(name)
    else values[name] = value
  }
  return { values, missing }
}

/** Valeur scalaire utilisable comme paramètre d'URL ; `undefined` pour un objet, un tableau ou une valeur absente. */
export function paramValue(value: unknown): string | undefined {
  if (typeof value === 'string') return value === '' ? undefined : value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return undefined
}
