import { defaultDemoDir, type DemoData } from './demo/demo-mode.js'
import type { LlmSettings } from './llm/settings.js'

export type ServerMode = 'local' | 'demo'

export interface ServerOptions {
  mode: ServerMode
  projectsDir: string
  host: string
  port: number
  /** Jeton de session, obligatoire en mode local. */
  token?: string
  /** `APIVOLT_IN_DOCKER=1` : écoute 0.0.0.0, `Host` accepté sur tout port. */
  inDocker?: boolean
  /** Mode démo (obligatoire) : valeur exacte attendue de l'en-tête `Host` (`APIVOLT_PUBLIC_HOST`, minuscules). */
  publicHost?: string
  /** Mode démo : `APIVOLT_TRUST_PROXY=1`, l'IP du client vient de `X-Real-IP` (posé par nginx). */
  trustProxy?: boolean
  /** Mode démo (obligatoire) : projets lus au démarrage par `loadDemo` (hôtes autorisés, retouches préparées). */
  demo?: DemoData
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
 * Mode démo : `APIVOLT_PUBLIC_HOST` (obligatoire), `APIVOLT_DEMO_DIR` (défaut : `demo/projects` du paquet) et
 * `APIVOLT_TRUST_PROXY=1` (IP du client lue dans `X-Real-IP`).
 * Mode local : `APIVOLT_PROJECTS_DIR` remplace le dossier par défaut quand aucun dossier n'est passé en argument (image
 * Docker : `/data`) ; ignorée en mode démo, pour qu'une même image démarre dans les deux modes.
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

  const common = { host: inDocker ? '0.0.0.0' : '127.0.0.1', port, inDocker }
  if (modeRaw === 'local') return { mode: modeRaw, projectsDir: projectsDir ?? (env.APIVOLT_PROJECTS_DIR || DEFAULT_PROJECTS_DIR), ...common, open }

  // Mode démo : projets embarqués (ou APIVOLT_DEMO_DIR), hôte public obligatoire, jamais d'ouverture du navigateur.
  if (projectsDir !== undefined) {
    throw new OptionsError('Mode démo : le dossier des projets se règle par APIVOLT_DEMO_DIR, pas en argument.')
  }
  const publicHost = env.APIVOLT_PUBLIC_HOST?.trim().toLowerCase()
  if (!publicHost) {
    throw new OptionsError('Mode démo : APIVOLT_PUBLIC_HOST est obligatoire (ex. apivolt.example.com).')
  }
  return {
    mode: modeRaw,
    projectsDir: env.APIVOLT_DEMO_DIR || defaultDemoDir(),
    ...common,
    open: false,
    publicHost,
    trustProxy: env.APIVOLT_TRUST_PROXY === '1',
  }
}

/**
 * Mode local dans Docker : le serveur écoute 0.0.0.0 dans le conteneur ; seul `-p 127.0.0.1:…` garde l'interface
 * (et le jeton dans les journaux) hors du réseau. Rappel affiché au démarrage, `undefined` hors de ce cas.
 */
export function dockerLocalWarning(options: Pick<ServerOptions, 'mode' | 'inDocker' | 'port'>): string | undefined {
  if (options.mode !== 'local' || !options.inDocker) return undefined
  return (
    `Attention : mode local dans Docker. Publiez le port sur 127.0.0.1 seulement ` +
    `(-p 127.0.0.1:${options.port}:${options.port}), sinon l'interface est joignable depuis le réseau.`
  )
}
