import OpenAI, { APIConnectionTimeoutError, APIError, APIUserAbortError } from 'openai'
import type { LlmSettings } from './settings.js'

export type LlmMessage = { role: 'system' | 'user' | 'assistant'; content: string }

/** Seul point de contact avec le réseau pour le LLM ; injectable dans les tests. `signal` interrompt l'appel. */
export type LlmCaller = (messages: LlmMessage[], signal?: AbortSignal) => Promise<string>

/** Erreur d'appel au modèle, au message sûr (statut ou cause, jamais le texte du fournisseur ni la clé). */
export class LlmCallError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'LlmCallError'
  }
}

/** Appel interrompu : budget total dépassé (`timeout`) ou client parti / annulation (`aborted`). */
export class LlmAbortedError extends Error {
  readonly reason: 'timeout' | 'aborted'
  constructor(reason: 'timeout' | 'aborted', message?: string) {
    super(message ?? (reason === 'timeout' ? 'Délai total de la retouche dépassé.' : 'Retouche interrompue.'))
    this.name = 'LlmAbortedError'
    this.reason = reason
  }
}

export const LLM_TIMEOUT_MS = 120_000
export const LLM_TEMPERATURE = 0.2
/** Budget total d'un travail du modèle (retouche, spec depuis une documentation) : 1,5 fois le délai d'un appel. */
export const BUDGET_PER_TIMEOUT = 1.5
const DEFAULT_BASE_URL = 'https://api.openai.com/v1'

/** Délai d'un appel en ms : `timeoutSeconds` des réglages, sinon 120 s. */
export function llmTimeoutMs(settings: Pick<LlmSettings, 'timeoutSeconds'> | undefined): number {
  return settings?.timeoutSeconds !== undefined ? settings.timeoutSeconds * 1000 : LLM_TIMEOUT_MS
}

/** Budget total en ms, déduit du délai d'un appel (180 s par défaut). */
export function llmBudgetMs(settings: Pick<LlmSettings, 'timeoutSeconds'> | undefined): number {
  return Math.round(llmTimeoutMs(settings) * BUDGET_PER_TIMEOUT)
}

export const CONTEXT_TOO_SMALL_MESSAGE =
  'Le contexte du modèle est trop petit pour cette demande (spec, configuration et consignes). Augmentez sa longueur ' +
  'de contexte, 32 768 tokens conseillés (LM Studio : réglage Context Length du modèle ; Ollama : num_ctx).'

// Formulations des fournisseurs pour un prompt plus long que le contexte (OpenAI, llama.cpp / LM Studio, Ollama, vLLM…).
const CONTEXT_PATTERN =
  /context[_ ]length|context (size|window)|maximum context|n_ctx|exceeds the available context|too many tokens|prompt is too long|input is too long/i

/** Le texte du fournisseur sert seulement à reconnaître le cas : il n'est jamais renvoyé tel quel. */
function isContextError(err: APIError): boolean {
  let body: string
  try {
    body = JSON.stringify(err.error ?? '')
  } catch {
    body = ''
  }
  return CONTEXT_PATTERN.test(`${err.message} ${body}`)
}

type ClientDeps = { fetch?: (url: string | URL | Request, init?: RequestInit) => Promise<Response> }

function safeError(err: unknown, timeoutMs: number): LlmCallError | LlmAbortedError {
  if (err instanceof LlmCallError) return err
  if (err instanceof APIUserAbortError) return new LlmAbortedError('aborted')
  if (err instanceof APIConnectionTimeoutError) {
    return new LlmCallError(
      `Appel au modèle impossible (délai de ${Math.round(timeoutMs / 1000)} s dépassé). Un modèle local lent peut demander ` +
        'un délai plus long : timeoutSeconds dans ~/.apivolt/settings.json ou APIVOLT_LLM_TIMEOUT.',
    )
  }
  if (err instanceof APIError && typeof err.status === 'number') {
    if (isContextError(err)) return new LlmCallError(CONTEXT_TOO_SMALL_MESSAGE)
    return new LlmCallError(`Appel au modèle impossible (HTTP ${err.status}).`)
  }
  return new LlmCallError('Appel au modèle impossible (fournisseur injoignable).')
}

/**
 * Client compatible OpenAI (OpenAI, OpenRouter, point d'accès OpenAI d'Ollama). Valeurs explicites pour `baseURL` et
 * `apiKey` : le SDK ne doit pas aller lire `OPENAI_BASE_URL` / `OPENAI_API_KEY` à notre insu. Pas de
 * `response_format` (tous les fournisseurs ne l'acceptent pas) : l'extraction gère les blocs ```json.
 */
export function createLlmClient(settings: LlmSettings, deps: ClientDeps = {}): LlmCaller {
  const timeoutMs = llmTimeoutMs(settings)
  const client = new OpenAI({
    baseURL: settings.baseUrl ?? DEFAULT_BASE_URL,
    // Ollama n'exige pas de clé, mais le SDK en veut une.
    apiKey: settings.apiKey ?? 'sans-cle',
    timeout: timeoutMs,
    // Pas de nouvel essai du SDK : les reprises sont celles de la retouche, sous un budget total.
    maxRetries: 0,
    ...(deps.fetch ? { fetch: deps.fetch } : {}),
  })
  return async (messages, signal) => {
    let content: string | null | undefined
    try {
      const completion = await client.chat.completions.create(
        { model: settings.model, messages, temperature: LLM_TEMPERATURE },
        signal ? { signal } : undefined,
      )
      content = completion.choices?.[0]?.message?.content
    } catch (err) {
      throw safeError(err, timeoutMs)
    }
    if (typeof content !== 'string' || content.trim() === '') throw new LlmCallError('Réponse vide du modèle.')
    return content
  }
}
