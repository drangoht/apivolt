import SwaggerParser from '@apidevtools/swagger-parser'
import swagger2openapi from 'swagger2openapi'
import { parse as parseYaml } from 'yaml'
import type { OpenApiDoc } from '../../shared/operations.js'

export type { OpenApiDoc }

export const MAX_SPEC_BYTES = 5 * 1024 * 1024

export class SpecImportError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SpecImportError'
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function parseText(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    try {
      return parseYaml(text)
    } catch (error) {
      throw new SpecImportError(`Spécification illisible (ni JSON ni YAML valide) : ${describe(error)}`)
    }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Importe une spec OpenAPI 3.x ou Swagger 2 (JSON ou YAML, texte ou objet), la convertit en OpenAPI 3,
 * la valide et la déréférence. Les références externes (fichier, http) ne sont jamais suivies.
 */
export async function importSpec(raw: string | object): Promise<OpenApiDoc> {
  let parsed: unknown
  if (typeof raw === 'string') {
    if (Buffer.byteLength(raw, 'utf8') > MAX_SPEC_BYTES) {
      throw new SpecImportError('Spécification trop volumineuse (5 Mo maximum).')
    }
    parsed = parseText(raw)
  } else {
    if (JSON.stringify(raw).length > MAX_SPEC_BYTES) {
      throw new SpecImportError('Spécification trop volumineuse (5 Mo maximum).')
    }
    parsed = structuredClone(raw)
  }
  if (!isRecord(parsed) || (typeof parsed['openapi'] !== 'string' && typeof parsed['swagger'] !== 'string')) {
    throw new SpecImportError("Ce contenu n'est pas une spécification OpenAPI ou Swagger.")
  }

  try {
    let doc: object = parsed
    if (typeof parsed['swagger'] === 'string') {
      const converted = await swagger2openapi.convertObj(parsed as never, { patch: true, warnOnly: true })
      doc = converted.openapi
    }
    return (await SwaggerParser.validate(doc as never, {
      dereference: { circular: 'ignore' },
      resolve: { file: false, http: false },
    })) as OpenApiDoc
  } catch (error) {
    throw new SpecImportError(`Spécification invalide : ${describe(error)}`)
  }
}
