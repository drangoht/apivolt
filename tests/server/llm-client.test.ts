import { describe, expect, it, vi } from 'vitest'
import { createLlmClient, LlmAbortedError, LlmCallError } from '../../src/server/llm/client.js'

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

describe('createLlmClient', () => {
  it('appelle /chat/completions sur baseUrl avec le modèle, temperature 0.2, et renvoie le contenu', async () => {
    type Fetch = (url: string | URL | Request, init?: RequestInit) => Promise<Response>
    const fetch = vi.fn<Fetch>(async () =>
      jsonResponse(200, {
        id: 'x',
        object: 'chat.completion',
        created: 0,
        model: 'm',
        choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: '{"ok":1}' } }],
      }),
    )
    const llm = createLlmClient({ model: 'mon-modele', apiKey: 'sk-test', baseUrl: 'https://llm.test/v1' }, { fetch })
    expect(await llm([{ role: 'user', content: 'bonjour' }])).toBe('{"ok":1}')
    const [url, init] = fetch.mock.calls[0]!
    expect(String(url)).toBe('https://llm.test/v1/chat/completions')
    const body = JSON.parse(String(init!.body)) as Record<string, unknown>
    expect(body).toMatchObject({ model: 'mon-modele', temperature: 0.2, messages: [{ role: 'user', content: 'bonjour' }] })
    expect(body).not.toHaveProperty('response_format')
  })

  it('erreur HTTP : LlmCallError avec le statut, sans la clé ni le texte du fournisseur', async () => {
    const fetch = vi.fn(async () => jsonResponse(401, { error: { message: 'Incorrect API key provided: sk-test-secret' } }))
    const llm = createLlmClient({ model: 'm', apiKey: 'sk-test-secret', baseUrl: 'https://llm.test/v1' }, { fetch })
    const err = await llm([{ role: 'user', content: 'x' }]).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(LlmCallError)
    expect((err as Error).message).toContain('401')
    expect((err as Error).message).not.toContain('sk-test-secret')
  })

  it('aucun nouvel essai du SDK (maxRetries 0) : un 500 donne un seul appel réseau', async () => {
    const fetch = vi.fn(async () => jsonResponse(500, { error: { message: 'boum' } }))
    const llm = createLlmClient({ model: 'm', baseUrl: 'https://llm.test/v1' }, { fetch })
    await expect(llm([{ role: 'user', content: 'x' }])).rejects.toThrow(LlmCallError)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('signal déclenché : LlmAbortedError, requête annulée', async () => {
    const fetch = vi.fn(
      (_url: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true })
        }),
    )
    const llm = createLlmClient({ model: 'm', baseUrl: 'https://llm.test/v1' }, { fetch })
    const controller = new AbortController()
    const pending = llm([{ role: 'user', content: 'x' }], controller.signal)
    setTimeout(() => controller.abort(), 10)
    await expect(pending).rejects.toBeInstanceOf(LlmAbortedError)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('réponse sans contenu : LlmCallError', async () => {
    const fetch = vi.fn(async () =>
      jsonResponse(200, { choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: null } }] }),
    )
    const llm = createLlmClient({ model: 'm', baseUrl: 'http://127.0.0.1:11434/v1' }, { fetch })
    await expect(llm([{ role: 'user', content: 'x' }])).rejects.toThrow(LlmCallError)
  })
})
