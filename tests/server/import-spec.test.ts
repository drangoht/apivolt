import { readFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { importSpec } from '../../src/server/spec/import-spec.js'
import { listOperations } from '../../src/shared/operations.js'

const samples = path.resolve(import.meta.dirname, '../../openapi-samples')

describe('importSpec', () => {
  it("importe les spécifications d'exemple", async () => {
    const files = await readdir(samples)
    expect(files).toHaveLength(4)
    for (const file of files) {
      const doc = await importSpec(await readFile(path.join(samples, file), 'utf8'))
      expect(doc.openapi, file).toMatch(/^3\./)
      expect(listOperations(doc).length, file).toBeGreaterThan(0)
    }
  })

  it('importe Trefle en moins de 2 s', async () => {
    const text = await readFile(path.join(samples, 'trefle-io.yaml'), 'utf8')
    const start = performance.now()
    await importSpec(text)
    expect(performance.now() - start).toBeLessThan(2000)
  })

  it('déréférence les $ref', async () => {
    const doc = await importSpec({
      openapi: '3.0.0',
      info: { title: 't', version: '1' },
      paths: {
        '/a': {
          get: {
            responses: {
              '200': {
                description: 'ok',
                content: { 'application/json': { schema: { $ref: '#/components/schemas/A' } } },
              },
            },
          },
        },
      },
      components: { schemas: { A: { type: 'object', properties: { x: { type: 'string' } } } } },
    })
    const response = doc.paths['/a']!.get!.responses['200'] as unknown as {
      content: Record<string, { schema: Record<string, unknown> & { properties: { x: { type: string } } } }>
    }
    const schema = response.content['application/json']!.schema
    expect(schema['$ref']).toBeUndefined()
    expect(schema.properties.x.type).toBe('string')
  })

  it('convertit un Swagger 2 minimal en OpenAPI 3', async () => {
    const doc = await importSpec({
      swagger: '2.0',
      info: { title: 'Mini', version: '1' },
      host: 'api.example.com',
      basePath: '/v1',
      schemes: ['https'],
      paths: { '/ping': { get: { produces: ['application/json'], responses: { '200': { description: 'ok' } } } } },
    })
    expect(doc.openapi).toMatch(/^3\./)
    expect(doc.servers?.[0]?.url).toBe('https://api.example.com/v1')
    expect(listOperations(doc).map((o) => o.key)).toEqual(['GET /ping'])
  })

  it('accepte du JSON en texte', async () => {
    const doc = await importSpec(JSON.stringify({ openapi: '3.0.0', info: { title: 't', version: '1' }, paths: {} }))
    expect(doc.info.title).toBe('t')
  })

  it("refuse un texte qui n'est pas une spec avec un message lisible", async () => {
    await expect(importSpec('bonjour, ceci est un texte')).rejects.toThrow(/pas une spécification/)
    await expect(importSpec('{"a": 1}')).rejects.toThrow(/pas une spécification/)
    await expect(importSpec('a: [unclosed')).rejects.toThrow(/illisible/)
  })

  it('refuse une spec invalide', async () => {
    await expect(importSpec({ openapi: '3.0.0', info: {}, paths: {} })).rejects.toThrow(/invalide/)
  })

  it('refuse plus de 5 Mo', async () => {
    await expect(importSpec('x'.repeat(5 * 1024 * 1024 + 1))).rejects.toThrow(/volumineuse/)
  })

  it('ne suit pas les références externes', async () => {
    await expect(
      importSpec({
        openapi: '3.0.0',
        info: { title: 't', version: '1' },
        paths: { '/a': { $ref: './autre.yaml#/x' } },
      }),
    ).rejects.toThrow(/invalide/)
  })
})
