import type { OpenAPIV3 } from 'openapi-types'

export type OpenApiDoc = OpenAPIV3.Document

export type OperationEntry = {
  key: string
  method: string
  path: string
  op: OpenAPIV3.OperationObject
}

const METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const

/** Liste les opérations d'une spec ; `key` = "GET /pokemon" (même forme que dans apivolt.json). */
export function listOperations(spec: OpenApiDoc): OperationEntry[] {
  const entries: OperationEntry[] = []
  for (const [path, item] of Object.entries(spec.paths ?? {})) {
    if (!item) continue
    for (const method of METHODS) {
      const op = item[method]
      if (op) entries.push({ key: `${method.toUpperCase()} ${path}`, method: method.toUpperCase(), path, op })
    }
  }
  return entries
}

/** Opération en lecture (`GET …`) : seule forme qu'une page liste ou détail, appelée à l'affichage, peut utiliser. */
export function isReadOperation(operation: string): boolean {
  return operation.startsWith('GET ')
}
