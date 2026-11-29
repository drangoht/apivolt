import { readFileSync } from 'node:fs'
import path from 'node:path'
import { z } from 'zod'

/**
 * Réglages du modèle : jamais envoyés au navigateur, jamais journalisés (la clé surtout). `timeoutSeconds` : délai
 * d'un appel au modèle (120 s par défaut) ; le budget total d'une retouche en vaut 1,5 fois.
 */
export type LlmSettings = { baseUrl?: string; apiKey?: string; model: string; timeoutSeconds?: number }

export const MIN_TIMEOUT_SECONDS = 10
export const MAX_TIMEOUT_SECONDS = 3600

export class LlmSettingsError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'LlmSettingsError'
  }
}

const httpUrl = z.url({ protocol: /^https?$/, message: 'URL http ou https attendue' })

const timeoutSeconds = z.number().int().min(MIN_TIMEOUT_SECONDS).max(MAX_TIMEOUT_SECONDS)

const SettingsFileSchema = z.strictObject({
  baseUrl: httpUrl.optional(),
  apiKey: z.string().min(1).optional(),
  model: z.string().min(1).optional(),
  timeoutSeconds: timeoutSeconds.optional(),
})

export const SETTINGS_RELATIVE_PATH = path.join('.apivolt', 'settings.json')

function readSettingsFile(homeDir: string): z.infer<typeof SettingsFileSchema> {
  const file = path.join(homeDir, SETTINGS_RELATIVE_PATH)
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return {}
    throw new LlmSettingsError(`~/.apivolt/settings.json : lecture impossible (${(err as NodeJS.ErrnoException).code ?? 'erreur'}).`)
  }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    // Pas le message de JSON.parse : il cite un extrait du fichier, qui peut contenir la clé.
    throw new LlmSettingsError('~/.apivolt/settings.json : JSON invalide.')
  }
  const parsed = SettingsFileSchema.safeParse(raw)
  if (!parsed.success) {
    // Chemins des champs seulement : jamais les valeurs reçues.
    const fields = [...new Set(parsed.error.issues.map((i) => i.path.join('.') || '(racine)'))].join(', ')
    throw new LlmSettingsError(
      `~/.apivolt/settings.json : champ(s) invalide(s) : ${fields} (attendu : { baseUrl?, apiKey?, model, timeoutSeconds? }, ` +
        `timeoutSeconds entier de ${MIN_TIMEOUT_SECONDS} à ${MAX_TIMEOUT_SECONDS}).`,
    )
  }
  return parsed.data
}

const nonEmpty = (value: string | undefined) => (value === undefined || value === '' ? undefined : value)

/**
 * Réglages LLM : `APIVOLT_LLM_BASE_URL`, `APIVOLT_LLM_API_KEY`, `APIVOLT_LLM_MODEL`, `APIVOLT_LLM_TIMEOUT` (secondes ;
 * une variable vide compte comme absente), puis `<homeDir>/.apivolt/settings.json`, champ par champ. `undefined` si
 * aucun modèle n'est défini.
 */
export function loadLlmSettings(
  env: Readonly<Record<string, string | undefined>>,
  homeDir: string,
): LlmSettings | undefined {
  const file = readSettingsFile(homeDir)
  const envBaseUrl = nonEmpty(env.APIVOLT_LLM_BASE_URL)
  if (envBaseUrl !== undefined && !httpUrl.safeParse(envBaseUrl).success) {
    throw new LlmSettingsError('APIVOLT_LLM_BASE_URL : URL http ou https attendue.')
  }
  const envTimeout = nonEmpty(env.APIVOLT_LLM_TIMEOUT)
  let timeout = file.timeoutSeconds
  if (envTimeout !== undefined) {
    const parsed = timeoutSeconds.safeParse(/^\d+$/.test(envTimeout) ? Number(envTimeout) : Number.NaN)
    if (!parsed.success) {
      throw new LlmSettingsError(
        `APIVOLT_LLM_TIMEOUT : nombre entier de secondes attendu (de ${MIN_TIMEOUT_SECONDS} à ${MAX_TIMEOUT_SECONDS}).`,
      )
    }
    timeout = parsed.data
  }
  const model = nonEmpty(env.APIVOLT_LLM_MODEL) ?? file.model
  if (model === undefined) return undefined
  const baseUrl = envBaseUrl ?? file.baseUrl
  const apiKey = nonEmpty(env.APIVOLT_LLM_API_KEY) ?? file.apiKey
  return {
    model,
    ...(baseUrl ? { baseUrl } : {}),
    ...(apiKey ? { apiKey } : {}),
    ...(timeout !== undefined ? { timeoutSeconds: timeout } : {}),
  }
}

/** Pour la CLI : réglages invalides signalés (sans valeur) puis ignorés, le serveur démarre sans LLM. */
export function loadLlmSettingsOrWarn(
  env: Readonly<Record<string, string | undefined>>,
  homeDir: string,
  warn: (message: string) => void = console.warn,
): LlmSettings | undefined {
  try {
    return loadLlmSettings(env, homeDir)
  } catch (err) {
    if (!(err instanceof LlmSettingsError)) throw err
    warn(`${err.message} Retouches par LLM désactivées.`)
    return undefined
  }
}
