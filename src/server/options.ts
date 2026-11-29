import type { LlmSettings } from './llm/settings.js'

export type ServerMode = 'local' | 'demo'

export interface ServerOptions {
  mode: ServerMode
  projectsDir: string
  host: string
  port: number
  /** Jeton de session, obligatoire en mode local. */
  token?: string
  allowHosts?: string[]
  /** `APIVOLT_IN_DOCKER=1` : écoute 0.0.0.0, `Host` accepté sur tout port. */
  inDocker?: boolean
  /** Réglages LLM (mode local) ; lus par la CLI via `loadLlmSettings`, jamais renvoyés au client. */
  llm?: LlmSettings
}

/** Options de la ligne de commande : celles du serveur, plus l'ouverture du navigateur. */
export interface CliOptions extends ServerOptions {
  open: boolean
}

export const DEFAULT_PORT = 4317
export const DEFAULT_PROJECTS_DIR = './apivolt-projects'

export class OptionsError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'OptionsError'
  }
}

export function parsePort(value: string, label: string): number {
  if (!/^\d{1,5}$/.test(value)) throw new OptionsError(`${label} : port invalide "${value}" (1 à 65535).`)
  const port = Number(value)
  if (port < 1 || port > 65535) throw new OptionsError(`${label} : port invalide "${value}" (1 à 65535).`)
  return port
}

/**
 * `apivolt [dossier] [--port n] [--no-open]` + variables `APIVOLT_MODE` (local|demo), `APIVOLT_PORT` (4317 par
 * défaut, `--port` l'emporte) et `APIVOLT_IN_DOCKER` (`1` : écoute 0.0.0.0, pas d'ouverture du navigateur).
 * Le jeton n'est pas lu ici : la CLI le génère à chaque lancement.
 */
export function loadOptions(argv: readonly string[], env: Readonly<Record<string, string | undefined>>): CliOptions {
  const modeRaw = env.APIVOLT_MODE ?? 'local'
  if (modeRaw !== 'local' && modeRaw !== 'demo') {
    throw new OptionsError(`APIVOLT_MODE : valeur inconnue "${modeRaw}" (attendu : local ou demo).`)
  }
  const inDocker = env.APIVOLT_IN_DOCKER === '1'
  let port = env.APIVOLT_PORT ? parsePort(env.APIVOLT_PORT, 'APIVOLT_PORT') : DEFAULT_PORT
  let projectsDir: string | undefined
  let open = !inDocker

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!
    if (arg === '--no-open') open = false
    else if (arg === '--port') {
      const value = argv[++i]
      if (value === undefined) throw new OptionsError('--port : valeur manquante.')
      port = parsePort(value, '--port')
    } else if (arg.startsWith('--port=')) port = parsePort(arg.slice('--port='.length), '--port')
    else if (arg.startsWith('-')) throw new OptionsError(`Option inconnue : ${arg}`)
    else if (projectsDir === undefined) projectsDir = arg
    else throw new OptionsError(`Argument en trop : ${arg}`)
  }

  return {
    mode: modeRaw,
    projectsDir: projectsDir ?? DEFAULT_PROJECTS_DIR,
    host: inDocker ? '0.0.0.0' : '127.0.0.1',
    port,
    inDocker,
    open,
  }
}
