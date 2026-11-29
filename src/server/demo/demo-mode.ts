import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Hono, type MiddlewareHandler } from 'hono'
import { z } from 'zod'
import { checkConfigConsistency } from '../../shared/config-checks.js'
import { isReadOperation } from '../../shared/operations.js'
import { parseConfig, type ApivoltConfig } from '../../shared/config-schema.js'
import { sensitiveChanges } from '../projects/sensitive.js'
import { ProjectStore, type Project } from '../projects/store.js'
import { jsonError, makeRedactor } from '../routes/errors.js'

/** Retouche préparée à l'avance (aucun appel LLM en démo), appliquée dans le navigateur du visiteur. */
export type PreparedRetouche = { id: string; instruction: string; page: string; config: ApivoltConfig }

/** Ce que le mode démo lit au démarrage, une fois pour toutes (le dossier est en lecture seule). */
export type DemoData = {
  /** Noms d'hôte (minuscules) des `api.baseUrl` des projets de démo lisibles : liste blanche du relais. */
  allowHosts: string[]
  /** Retouches valides par projet. */
  retouches: Map<string, PreparedRetouche[]>
  /** Opérations que le relais accepte par projet : celles de la config de base et des retouches valides. */
  operations: Map<string, Set<string>>
}

export type DemoLog = (line: string) => void

export const RETOUCHES_FILE = 'retouches.json'
const MAX_RETOUCHES = 20

const RetoucheEntrySchema = z.strictObject({
  id: z
    .string()
    .max(64)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, { message: 'identifiant attendu en [a-z0-9-]' }),
  instruction: z.string().trim().min(1).max(300),
  page: z.string().min(1).max(200),
  config: z.unknown(),
})

/** `<paquet>/demo/projects`, résolu depuis ce fichier (src/server/demo ou dist/server/demo), jamais depuis le cwd. */
export function defaultDemoDir(): string {
  return fileURLToPath(new URL('../../../demo/projects', import.meta.url))
}

/** Valide une entrée de `retouches.json` pour ce projet. */
export function checkRetouche(raw: unknown, project: Project): { ok: true; value: PreparedRetouche } | { ok: false; error: string } {
  const entry = RetoucheEntrySchema.safeParse(raw)
  if (!entry.success) {
    return { ok: false, error: entry.error.issues.map((i) => `${i.path.join('.') || '(racine)'} : ${i.message}`).join(' ; ') }
  }
  const parsed = parseConfig(entry.data.config)
  if (!parsed.ok) return { ok: false, error: parsed.errors.join(' ; ') }
  const problems = checkConfigConsistency(parsed.config, project.spec)
  if (problems.length > 0) return { ok: false, error: problems.join(' ; ') }
  const changed = sensitiveChanges(parsed.config, project.config)
  if (changed.length > 0) return { ok: false, error: `${changed.join(' et ')} modifié(s) par rapport à la config de base` }
  if (!parsed.config.pages.some((p) => p.id === entry.data.page)) {
    return { ok: false, error: `page "${entry.data.page}" absente de la config` }
  }
  const { id, instruction, page } = entry.data
  return { ok: true, value: { id, instruction, page, config: parsed.config } }
}

async function readRetouches(dir: string, project: Project, log: DemoLog): Promise<PreparedRetouche[]> {
  let text: string
  try {
    text = await readFile(path.join(dir, project.id, RETOUCHES_FILE), 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    log(`[apivolt] démo : ${project.id}/${RETOUCHES_FILE} illisible, retouches ignorées.`)
    return []
  }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    log(`[apivolt] démo : ${project.id}/${RETOUCHES_FILE} n'est pas du JSON valide, retouches ignorées.`)
    return []
  }
  if (!Array.isArray(raw)) {
    log(`[apivolt] démo : ${project.id}/${RETOUCHES_FILE} doit être un tableau, retouches ignorées.`)
    return []
  }
  const kept: PreparedRetouche[] = []
  const seen = new Set<string>()
  raw.forEach((item: unknown, index) => {
    const label = typeof (item as { id?: unknown })?.id === 'string' ? `"${(item as { id: string }).id}"` : `n° ${index + 1}`
    if (kept.length >= MAX_RETOUCHES) {
      log(`[apivolt] démo : ${project.id} : retouche ${label} ignorée (${MAX_RETOUCHES} au plus).`)
      return
    }
    const result = checkRetouche(item, project)
    if (!result.ok) {
      log(`[apivolt] démo : ${project.id} : retouche ${label} ignorée : ${result.error}`)
      return
    }
    if (seen.has(result.value.id)) {
      log(`[apivolt] démo : ${project.id} : retouche ${label} ignorée : identifiant en double.`)
      return
    }
    seen.add(result.value.id)
    kept.push(result.value)
  })
  return kept
}

/**
 * Lit les projets de démo : hôtes autorisés, retouches préparées (chaque entrée validée : schéma, cohérence avec la
 * spec, `api`/`auth` identiques à la config de base, page existante ; les invalides sont écartées avec une ligne de
 * journal) et opérations accessibles au relais. Un projet illisible est écarté (aucun hôte ajouté).
 */
export async function loadDemo(dir: string, log: DemoLog = (line) => console.warn(line)): Promise<DemoData> {
  const redact = makeRedactor(dir)
  const store = new ProjectStore(dir, { readOnly: true })
  const hosts = new Set<string>()
  const retouches = new Map<string, PreparedRetouche[]>()
  const operations = new Map<string, Set<string>>()

  for (const summary of await store.list()) {
    let project: Project
    try {
      project = await store.get(summary.id)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      log(`[apivolt] démo : ${summary.id} écarté : ${redact(message)}`)
      continue
    }
    hosts.add(new URL(project.config.api.baseUrl).hostname.toLowerCase())
    const list = await readRetouches(dir, project, (line) => log(redact(line)))
    retouches.set(project.id, list)
    // Démo en lecture seule : le relais ne s'ouvre qu'aux opérations GET affichées (config de base et retouches).
    const shown = [project.config, ...list.map((r) => r.config)].flatMap((c) => c.pages.map((p) => p.operation))
    operations.set(project.id, new Set(shown.filter(isReadOperation)))
  }
  return { allowHosts: [...hosts].sort(), retouches, operations }
}

/** En-têtes de sécurité du mode démo (le mode local peut afficher des images http d'API locales : pas de CSP). */
export const DEMO_CSP = [
  "default-src 'self'",
  "img-src 'self' https: data:",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
].join('; ')

export function demoSecurityHeaders(): MiddlewareHandler {
  return async (c, next) => {
    await next()
    c.header('Content-Security-Policy', DEMO_CSP)
    c.header('X-Content-Type-Options', 'nosniff')
    c.header('Referrer-Policy', 'no-referrer')
  }
}

/**
 * `Host` doit valoir exactement l'hôte public (sans casse) ; le port n'est admis que s'il fait partie de
 * `APIVOLT_PUBLIC_HOST`. Sinon 421 (contre le DNS rebinding et les vhosts détournés).
 */
export function demoHostGuard(publicHost: string): MiddlewareHandler {
  const expected = publicHost.toLowerCase()
  return async (c, next) => {
    const host = c.req.header('host')?.toLowerCase()
    if (host !== expected) return jsonError(c, 421, 'Hôte inattendu.')
    await next()
  }
}

const WRITE_REFUSED = 'Démo en lecture seule : installez Apivolt pour modifier vos projets.'

/**
 * Routes propres à la démo sous `/api/projects` : écritures refusées d'emblée (403, sans lire le corps ni importer
 * de spec) et retouches préparées.
 */
export function demoProjectRoutes(demo: DemoData): Hono {
  const routes = new Hono()
  routes.post('/', (c) => jsonError(c, 403, WRITE_REFUSED))
  routes.put('/:id/config', (c) => jsonError(c, 403, WRITE_REFUSED))
  routes.post('/:id/restore', (c) => jsonError(c, 403, WRITE_REFUSED))
  routes.get('/:id/retouches', (c) => {
    const list = demo.retouches.get(c.req.param('id'))
    return list ? c.json(list) : jsonError(c, 404, 'Projet introuvable.')
  })
  return routes
}
