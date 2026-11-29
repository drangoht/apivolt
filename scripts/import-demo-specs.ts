/**
 * Régénère `demo/projects/<id>/openapi.json` (spec normalisée par `importSpec`) depuis `openapi-samples/`.
 * Avec `--defaults <dossier>`, écrit aussi la config par défaut de chaque projet dans ce dossier (point de départ des
 * `apivolt.json` retouchés à la main ; jamais dans `demo/`).
 *
 *   npx tsx scripts/import-demo-specs.ts [--defaults <dossier>]
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { buildDefaultConfig } from '../src/server/defaults/default-config.js'
import { importSpec } from '../src/server/spec/import-spec.js'

const ROOT = path.resolve(import.meta.dirname, '..')
export const DEMO_SOURCES = [
  { id: 'pokeapi', file: 'pokeapi.yml', name: 'PokeAPI' },
  { id: 'catapi', file: 'catapi.yaml', name: 'The Cat API' },
] as const

async function main(argv: string[]): Promise<void> {
  const i = argv.indexOf('--defaults')
  const defaultsDir = i >= 0 ? argv[i + 1] : undefined
  if (i >= 0 && !defaultsDir) throw new Error('--defaults : dossier manquant.')
  for (const source of DEMO_SOURCES) {
    const spec = await importSpec(await readFile(path.join(ROOT, 'openapi-samples', source.file), 'utf8'))
    const dir = path.join(ROOT, 'demo', 'projects', source.id)
    await mkdir(dir, { recursive: true })
    await writeFile(path.join(dir, 'openapi.json'), `${JSON.stringify(spec, null, 2)}\n`)
    console.log(`${source.id}/openapi.json écrit.`)
    if (defaultsDir) {
      await mkdir(defaultsDir, { recursive: true })
      const config = buildDefaultConfig(spec, source.name)
      await writeFile(path.join(defaultsDir, `${source.id}.default.json`), `${JSON.stringify(config, null, 2)}\n`)
    }
  }
}

main(process.argv.slice(2)).catch((err: unknown) => {
  console.error(`Erreur : ${err instanceof Error ? err.message : String(err)}`)
  process.exit(1)
})
