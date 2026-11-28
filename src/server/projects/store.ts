import { access, copyFile, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { parseConfig, type ApivoltConfig } from '../../shared/config-schema.js'
import type { OpenApiDoc } from '../../shared/operations.js'
import { importSpec } from '../spec/import-spec.js'

export type ProjectSummary = { id: string; name: string; error?: string }
export type Project = { id: string; spec: OpenApiDoc; config: ApivoltConfig }

export class ProjectError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ProjectError'
  }
}

export class ReadOnlyError extends Error {
  constructor() {
    super('Mode lecture seule : aucune écriture possible.')
    this.name = 'ReadOnlyError'
  }
}

const SPEC_FILE = 'openapi.json'
const CONFIG_FILE = 'apivolt.json'
const HISTORY_DIR = 'history'
const HISTORY_KEEP = 50
const ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const VERSION_PATTERN = /^[0-9TZ.-]+\.json$/

/** Nom libre -> identifiant `[a-z0-9-]` : séparateurs de chemin, `..` et lettres de lecteur ne survivent pas. */
export function normalizeId(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function isErrno(error: unknown, code: string): boolean {
  return (error as NodeJS.ErrnoException).code === code
}

export class ProjectStore {
  private readonly root: string

  constructor(
    rootDir: string,
    private readonly opts: { readOnly: boolean },
  ) {
    this.root = path.resolve(rootDir)
  }

  private assertWritable(): void {
    if (this.opts.readOnly) throw new ReadOnlyError()
  }

  private dir(id: string): string {
    if (!ID_PATTERN.test(id)) throw new ProjectError(`Identifiant de projet invalide : "${id}".`)
    const dir = path.join(this.root, id)
    if (path.dirname(dir) !== this.root) throw new ProjectError(`Identifiant de projet invalide : "${id}".`)
    return dir
  }

  async list(): Promise<ProjectSummary[]> {
    let entries
    try {
      entries = await readdir(this.root, { withFileTypes: true })
    } catch (error) {
      if (isErrno(error, 'ENOENT')) return []
      throw error
    }
    const summaries: ProjectSummary[] = []
    for (const entry of entries) {
      if (!entry.isDirectory() || !ID_PATTERN.test(entry.name)) continue
      try {
        const project = await this.get(entry.name)
        summaries.push({ id: project.id, name: project.config.name })
      } catch (error) {
        summaries.push({ id: entry.name, name: entry.name, error: errorMessage(error) })
      }
    }
    return summaries.sort((a, b) => a.id.localeCompare(b.id))
  }

  /** Spec seule : utile quand `apivolt.json` est cassé (restauration d'une version). */
  async getSpec(id: string): Promise<OpenApiDoc> {
    const dir = this.dir(id)
    return (await this.readJson(path.join(dir, SPEC_FILE), `${id}/${SPEC_FILE}`)) as OpenApiDoc
  }

  async get(id: string): Promise<Project> {
    const dir = this.dir(id)
    const spec = await this.getSpec(id)
    const rawConfig = await this.readJson(path.join(dir, CONFIG_FILE), `${id}/${CONFIG_FILE}`)
    const parsed = parseConfig(rawConfig)
    if (!parsed.ok) throw new ProjectError(`${id}/${CONFIG_FILE} invalide : ${parsed.errors.join(' ; ')}`)
    return { id, spec, config: parsed.config }
  }

  private async readJson(file: string, label: string): Promise<unknown> {
    let text: string
    try {
      text = await readFile(file, 'utf8')
    } catch (error) {
      if (isErrno(error, 'ENOENT')) throw new ProjectError(`Fichier manquant : ${label}.`)
      throw new ProjectError(`Lecture impossible de ${label} : ${errorMessage(error)}`)
    }
    try {
      return JSON.parse(text)
    } catch (error) {
      throw new ProjectError(`${label} n'est pas du JSON valide : ${errorMessage(error)}`)
    }
  }

  async create(name: string, rawSpec: string | object, config: ApivoltConfig): Promise<string> {
    this.assertWritable()
    const base = normalizeId(name)
    if (!base) throw new ProjectError('Nom de projet invalide : aucun caractère utilisable.')
    const parsed = parseConfig(config)
    if (!parsed.ok) throw new ProjectError(`Configuration invalide : ${parsed.errors.join(' ; ')}`)
    const spec = await importSpec(rawSpec)

    await mkdir(this.root, { recursive: true })
    for (let n = 1; ; n++) {
      const id = n === 1 ? base : `${base}-${n}`
      const dir = this.dir(id)
      try {
        await mkdir(dir)
      } catch (error) {
        if (isErrno(error, 'EEXIST')) continue
        throw error
      }
      try {
        await mkdir(path.join(dir, HISTORY_DIR))
        await writeFile(path.join(dir, SPEC_FILE), JSON.stringify(spec, null, 2))
        await writeFile(path.join(dir, CONFIG_FILE), JSON.stringify(parsed.config, null, 2))
      } catch (error) {
        await rm(dir, { recursive: true, force: true })
        throw error
      }
      return id
    }
  }

  async saveConfig(id: string, config: ApivoltConfig): Promise<void> {
    this.assertWritable()
    const dir = this.dir(id)
    const parsed = parseConfig(config)
    if (!parsed.ok) throw new ProjectError(`Configuration invalide : ${parsed.errors.join(' ; ')}`)
    await this.archiveCurrent(dir)
    await writeFile(path.join(dir, CONFIG_FILE), JSON.stringify(parsed.config, null, 2))
  }

  /** Copie `apivolt.json` dans `history/` (horodatage ISO sans `:`) et ne garde que les 50 dernières. */
  private async archiveCurrent(dir: string): Promise<void> {
    const historyDir = path.join(dir, HISTORY_DIR)
    // Le projet doit exister avant toute création de dossier (pas de projet fantôme).
    try {
      await access(path.join(dir, CONFIG_FILE))
    } catch {
      throw new ProjectError('Projet introuvable.')
    }
    await mkdir(historyDir, { recursive: true })
    const existing = new Set(await readdir(historyDir))
    const stamp = new Date().toISOString().replaceAll(':', '-').slice(0, -1)
    let fileName = `${stamp}Z.json`
    // Même milliseconde : suffixe numérique rempli, qui garde l'ordre lexicographique = ordre chronologique.
    for (let n = 2; existing.has(fileName); n++) fileName = `${stamp}Z${String(n).padStart(3, '0')}.json`
    try {
      await copyFile(path.join(dir, CONFIG_FILE), path.join(historyDir, fileName))
    } catch (error) {
      if (isErrno(error, 'ENOENT')) throw new ProjectError('Projet introuvable.')
      throw error
    }
    const versions = (await readdir(historyDir)).filter((f) => VERSION_PATTERN.test(f)).sort()
    for (const old of versions.slice(0, Math.max(0, versions.length - HISTORY_KEEP))) {
      await rm(path.join(historyDir, old), { force: true })
    }
  }

  /** Versions disponibles, la plus récente d'abord. */
  async history(id: string): Promise<string[]> {
    const dir = this.dir(id)
    try {
      const files = await readdir(path.join(dir, HISTORY_DIR))
      return files.filter((f) => VERSION_PATTERN.test(f)).sort().reverse()
    } catch (error) {
      if (isErrno(error, 'ENOENT')) return []
      throw error
    }
  }

  /** Lit et valide (schéma seulement) une version de l'historique, sans rien écrire. */
  async readVersion(id: string, version: string): Promise<ApivoltConfig> {
    const dir = this.dir(id)
    if (!VERSION_PATTERN.test(version)) throw new ProjectError(`Version invalide : "${version}".`)
    const content = await this.readJson(path.join(dir, HISTORY_DIR, version), `${id}/${HISTORY_DIR}/${version}`)
    const parsed = parseConfig(content)
    if (!parsed.ok) throw new ProjectError(`Version invalide : ${parsed.errors.join(' ; ')}`)
    return parsed.config
  }

  async restore(id: string, version: string): Promise<void> {
    this.assertWritable()
    const dir = this.dir(id)
    const config = await this.readVersion(id, version)
    await this.archiveCurrent(dir)
    await writeFile(path.join(dir, CONFIG_FILE), JSON.stringify(config, null, 2))
  }
}
