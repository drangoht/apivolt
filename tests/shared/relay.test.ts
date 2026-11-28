import { describe, expect, it } from 'vitest'
import { RelayInputSchema } from '../../src/shared/relay.js'

describe('RelayInputSchema', () => {
  it('accepte une entrée complète', () => {
    const input = {
      projectId: 'pokeapi',
      operation: 'GET /pokemon/{name}',
      pathParams: { name: 'pikachu' },
      query: { limit: '20', tags: ['a', 'b'] },
      body: { any: 'thing' },
      credential: 'secret',
    }
    expect(RelayInputSchema.parse(input)).toEqual(input)
  })

  it('accepte une entrée minimale', () => {
    expect(RelayInputSchema.safeParse({ projectId: 'p', operation: 'GET /x' }).success).toBe(true)
  })

  it.each([
    [{ operation: 'GET /x' }],
    [{ projectId: 'p', operation: 'TRACE /x' }],
    [{ projectId: 'p', operation: 'https://evil.example/' }],
    [{ projectId: 'p', operation: 'GET /x', url: 'http://169.254.169.254/' }],
    [{ projectId: 'p', operation: 'GET /x', headers: { cookie: 'a' } }],
    [{ projectId: 'p', operation: 'GET /x', pathParams: { id: 3 } }],
    [{ projectId: 'p', operation: 'GET /x', query: { q: { nested: true } } }],
    [{ projectId: 'p', operation: 'GET /x', credential: 42 }],
  ])('refuse %j', (input) => {
    expect(RelayInputSchema.safeParse(input).success).toBe(false)
  })
})
