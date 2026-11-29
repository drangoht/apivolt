import { useQuery } from '@tanstack/react-query'
import type { ApivoltConfig } from '../shared/config-schema.js'
import type { RelayErrorCode, RelayInput, RelayResult } from '../shared/relay.js'

// Appels au serveur Apivolt (même origine : le cookie de session part tout seul) et hooks TanStack Query.

export type ProjectSummary = { id: string; name: string; error?: string }
export type ProjectData = { spec: unknown; config: ApivoltConfig }
export type Mode = 'local' | 'demo'
export type PreparedRetouche = { id: string; instruction: string; page: string; config: ApivoltConfig }
export type LlmStatus = { available: boolean; model?: string }

/** Erreur renvoyée par le serveur Apivolt (`{ error }` en français) ou panne réseau. */
export class ApiError extends Error {
  readonly status: number
  readonly details: string[] | undefined

  constructor(status: number, message: string, details?: string[]) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.details = details
  }
}

const RELAY_ERROR_CODES: ReadonlySet<string> = new Set<RelayErrorCode>(['TOO_LARGE', 'TIMEOUT', 'FORBIDDEN_HOST', 'NETWORK'])

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

async function send(path: string, init?: { method?: string; body?: unknown; headers?: Record<string, string>; signal?: AbortSignal }) {
  const headers: Record<string, string> = { Accept: 'application/json', ...init?.headers }
  const options: RequestInit = { method: init?.method ?? 'GET', headers, credentials: 'same-origin' }
  if (init?.signal) options.signal = init.signal
  if (init?.body !== undefined) {
    headers['Content-Type'] = 'application/json'
    options.body = JSON.stringify(init.body)
  }
  let response: Response
  try {
    response = await fetch(path, options)
  } catch {
    if (init?.signal?.aborted) throw new ApiError(0, 'Requête annulée.')
    throw new ApiError(0, 'Serveur Apivolt injoignable. Vérifiez qu’il tourne toujours.')
  }
  let json: unknown
  try {
    json = await response.json()
  } catch {
    json = undefined
  }
  return { response, json }
}

function toApiError(status: number, json: unknown): ApiError {
  if (isObject(json) && typeof json.error === 'string') {
    const details = Array.isArray(json.details) ? json.details.filter((d): d is string => typeof d === 'string') : undefined
    return new ApiError(status, json.error, details)
  }
  if (status === 403) return new ApiError(status, 'Action non disponible dans la démo.')
  return new ApiError(status, `Réponse inattendue du serveur Apivolt (statut ${status}).`)
}

async function request<T>(path: string, init?: Parameters<typeof send>[1]): Promise<T> {
  const { response, json } = await send(path, init)
  if (!response.ok) throw toApiError(response.status, json)
  return json as T
}

export const api = {
  async mode(): Promise<{ mode: Mode }> {
    const body = await request<unknown>('/api/mode')
    const mode = isObject(body) ? body.mode : undefined
    if (mode !== 'local' && mode !== 'demo') throw new ApiError(0, 'Mode de fonctionnement du serveur illisible.')
    return { mode }
  },
  listProjects: () => request<ProjectSummary[]>('/api/projects'),
  getProject: (id: string) => request<ProjectData>(`/api/projects/${encodeURIComponent(id)}`),
  createProject: (input: { name: string; spec: string }) =>
    request<{ id: string }>('/api/projects', { method: 'POST', body: input }),
  /** Projet créé depuis l'URL d'une spec, téléchargée par le serveur ; mode local seulement. */
  createFromUrl: (input: { url: string; name?: string }) =>
    request<{ id: string }>('/api/projects/from-url', { method: 'POST', body: input }),
  /** Projet créé depuis une documentation en ligne (exploration + spec rédigée par le modèle) ; mode local seulement. */
  createFromDocs: (input: { url: string; name: string }, signal?: AbortSignal) =>
    request<{ id: string; warning?: string }>('/api/projects/from-docs', { method: 'POST', body: input, ...(signal ? { signal } : {}) }),
  updateConfig: (id: string, config: ApivoltConfig, options: { manual?: boolean } = {}) =>
    request<{ ok: true }>(`/api/projects/${encodeURIComponent(id)}/config`, {
      method: 'PUT',
      body: config,
      ...(options.manual ? { headers: { 'X-Apivolt-Manual': '1' } } : {}),
    }),
  /** Retouches préparées du projet (mode démo seulement ; 404 en mode local). */
  retouches: (id: string) => request<PreparedRetouche[]>(`/api/projects/${encodeURIComponent(id)}/retouches`),
  history: (id: string) => request<{ versions: string[] }>(`/api/projects/${encodeURIComponent(id)}/history`),
  restore: (id: string, version: string, options: { manual?: boolean } = {}) =>
    request<{ ok: true }>(`/api/projects/${encodeURIComponent(id)}/restore`, {
      method: 'POST',
      body: { version },
      ...(options.manual ? { headers: { 'X-Apivolt-Manual': '1' } } : {}),
    }),

  /** Disponibilité du modèle ; 404 (mode démo : routes absentes) = indisponible. */
  async llmStatus(): Promise<LlmStatus> {
    const { response, json } = await send('/api/llm/status')
    if (response.status === 404) return { available: false }
    if (!response.ok) throw toApiError(response.status, json)
    if (isObject(json) && json.available === true) {
      return { available: true, ...(typeof json.model === 'string' ? { model: json.model } : {}) }
    }
    return { available: false }
  },
  /** Proposition de retouche : rien n'est enregistré côté serveur. */
  retouch: (id: string, input: { instruction: string; page?: string }, signal?: AbortSignal) =>
    request<{ config: ApivoltConfig }>(`/api/projects/${encodeURIComponent(id)}/retouch`, {
      method: 'POST',
      body: input,
      ...(signal ? { signal } : {}),
    }),

  /**
   * Appel au relais. Les échecs du relais lui-même (`TOO_LARGE`, `TIMEOUT`…) et les réponses de l'API cible, même en
   * erreur, sont renvoyés comme résultat ; seule une requête refusée par le serveur Apivolt lève une `ApiError`.
   */
  async relay(input: RelayInput): Promise<RelayResult> {
    const { response, json } = await send('/api/relay', { method: 'POST', body: input })
    if (isObject(json) && typeof json.error === 'string' && RELAY_ERROR_CODES.has(json.error)) {
      return { error: json.error as RelayErrorCode, message: typeof json.message === 'string' ? json.message : '' }
    }
    if (!response.ok) throw toApiError(response.status, json)
    if (!isObject(json) || typeof json.status !== 'number') {
      throw new ApiError(response.status, 'Réponse du relais illisible.')
    }
    return json as RelayResult
  },
}

export function useMode() {
  return useQuery({ queryKey: ['mode'], queryFn: api.mode, staleTime: Infinity })
}

export type AppMode = { state: 'loading' | 'local' | 'demo'; error?: undefined } | { state: 'error'; error: unknown }

/** Mode de l'application, source unique : tant qu'il est inconnu ou en erreur, on ne présume pas du mode local. */
export function useAppMode(): AppMode & { retry: () => void } {
  const query = useMode()
  const retry = () => void query.refetch()
  if (query.isError) return { state: 'error', error: query.error, retry }
  if (query.data) return { state: query.data.mode, retry }
  return { state: 'loading', retry }
}

export function useProjects() {
  return useQuery({ queryKey: ['projects'], queryFn: api.listProjects })
}

export function useLlmStatus() {
  return useQuery({ queryKey: ['llm-status'], queryFn: api.llmStatus, staleTime: Infinity })
}

export function useRetouches(id: string) {
  return useQuery({ queryKey: ['retouches', id], queryFn: () => api.retouches(id), staleTime: Infinity })
}

export function useHistory(id: string) {
  return useQuery({ queryKey: ['history', id], queryFn: () => api.history(id) })
}

export function useProject(id: string) {
  return useQuery({ queryKey: ['project', id], queryFn: () => api.getProject(id) })
}

export type OperationParams = {
  pathParams?: Record<string, string>
  query?: Record<string, string | string[]>
  /** À fournir seulement si `config.auth.type !== 'none'`. */
  credential?: string
  /** `false` : pas d'appel (paramètre manquant, identifiant absent…). */
  enabled?: boolean
}

export function useOperation(projectId: string, operation: string, params: OperationParams = {}) {
  const { pathParams, query, credential, enabled = true } = params
  return useQuery({
    // Jamais l'identifiant lui-même dans la clé (visible dans le cache, les outils de débogage, une persistance
    // future) : seulement sa présence. Le changer passe par ProjectPage, qui vide les requêtes du projet.
    queryKey: ['relay', projectId, operation, pathParams ?? {}, query ?? {}, { hasCredential: credential !== undefined }],
    queryFn: () =>
      api.relay({
        projectId,
        operation,
        ...(pathParams ? { pathParams } : {}),
        ...(query ? { query } : {}),
        ...(credential !== undefined ? { credential } : {}),
      }),
    enabled,
  })
}
