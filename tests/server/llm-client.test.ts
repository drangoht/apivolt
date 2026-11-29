import { describe, expect, it, vi } from 'vitest'
import {
  CONTEXT_TOO_SMALL_MESSAGE,
  createLlmClient,
  LlmAbortedError,
  LlmCallError,
  llmBudgetMs,
  llmTimeoutMs,
} from '../../src/server/llm/client.js'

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

  it.each([
    [400, { error: 'request (10192 tokens) exceeds the available context size (4096 tokens), try increasing it' }],
    [400, { error: { message: "This model's maximum context length is 8192 tokens.", code: 'context_length_exceeded' } }],
    [500, { error: 'The number of tokens to keep from the initial prompt is greater than the context length (n_keep: 10192>= n_ctx: 4096).' }],
  ])('contexte trop petit (HTTP %i) : message dédié, sans le texte du fournisseur', async (status, body) => {
    const fetch = vi.fn(async () => jsonResponse(status, body))
    const llm = createLlmClient({ model: 'm', baseUrl: 'http://127.0.0.1:1234/v1' }, { fetch })
    const err = await llm([{ role: 'user', content: 'x' }]).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(LlmCallError)
    expect((err as Error).message).toBe(CONTEXT_TOO_SMALL_MESSAGE)
  })

  it('autre erreur 400 : statut seul', async () => {
    const fetch = vi.fn(async () => jsonResponse(400, { error: { message: 'model not found' } }))
    const llm = createLlmClient({ model: 'm', baseUrl: 'http://127.0.0.1:1234/v1' }, { fetch })
    const err = (await llm([{ role: 'user', content: 'x' }]).catch((e: unknown) => e)) as Error
    expect(err.message).toBe('Appel au modèle impossible (HTTP 400).')
  })

  it('délai par appel : timeoutSeconds, message qui indique le réglage', async () => {
    vi.useFakeTimers()
    try {
      const fetch = vi.fn(
        (_url: string | URL | Request, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true })
          }),
      )
      const llm = createLlmClient({ model: 'm', baseUrl: 'http://127.0.0.1:1234/v1', timeoutSeconds: 30 }, { fetch })
      const pending = llm([{ role: 'user', content: 'x' }]).catch((e: unknown) => e)
      await vi.advanceTimersByTimeAsync(29_000)
      expect(fetch).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(2_000)
      const err = (await pending) as Error
      expect(err).toBeInstanceOf(LlmCallError)
      expect(err.message).toContain('délai de 30 s dépassé')
      expect(err.message).toContain('timeoutSeconds')
    } finally {
      vi.useRealTimers()
    }
  })

  it('délai et budget par défaut : 120 s et 180 s ; budget = 1,5 × délai', () => {
    expect(llmTimeoutMs(undefined)).toBe(120_000)
    expect(llmBudgetMs({})).toBe(180_000)
    expect(llmTimeoutMs({ timeoutSeconds: 600 })).toBe(600_000)
    expect(llmBudgetMs({ timeoutSeconds: 600 })).toBe(900_000)
  })

  it('réponse sans contenu : LlmCallError', async () => {
    const fetch = vi.fn(async () =>
      jsonResponse(200, { choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: null } }] }),
    )
    const llm = createLlmClient({ model: 'm', baseUrl: 'http://127.0.0.1:11434/v1' }, { fetch })
    await expect(llm([{ role: 'user', content: 'x' }])).rejects.toThrow(LlmCallError)
  })
})
