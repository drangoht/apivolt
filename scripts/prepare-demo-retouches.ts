/**
 * Régénère les `retouches.json` de la démo avec un vrai LLM (exécuté à la main par l'auteur, résultat relu puis
 * commité ; la démo elle-même n'appelle jamais de modèle).
 *
 *   npx tsx scripts/prepare-demo-retouches.ts [--project <id>] [--dry-run]
 *
 * Les consignes viennent du `retouches.json` existant de chaque projet (`id`, `instruction`, `page`) : seules les
 * configurations sont recalculées, depuis l'`apivolt.json` de base. Réglages LLM : `APIVOLT_LLM_MODEL`,
 * `APIVOLT_LLM_BASE_URL`, `APIVOLT_LLM_API_KEY` ou `~/.apivolt/settings.json` ; refus de tourner sans eux.
 * Chaque résultat passe la même validation qu'au chargement de la démo (schéma, cohérence avec la spec, `api`/`auth`
 * inchangés, page existante) ; le fichier n'est écrit que si toutes les retouches du projet sont valides.
 */
import { readFile, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { checkRetouche, RETOUCHES_FILE, type PreparedRetouche } from '../src/server/demo/demo-mode.js'
import { createLlmClient } from '../src/server/llm/client.js'
import { retouchConfig } from '../src/server/llm/retouch.js'
import { loadLlmSettings } from '../src/server/llm/settings.js'
import { ProjectStore } from '../src/server/projects/store.js'

const DEMO_DIR = path.resolve(import.meta.dirname, '..', 'demo', 'projects')

type Instruction = { id: string; instruction: string; page: string }

function parseArgs(argv: string[]): { project?: string; dryRun: boolean } {
  let project: string | undefined
  let dryRun = false
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--dry-run') dryRun = true
    else if (arg === '--project') {
      project = argv[++i]
      if (!project) throw new Error('--project : identifiant manquant.')
    } else throw new Error(`Option inconnue : ${arg}`)
  }
  return { project, dryRun }
}

async function readInstructions(id: string): Promise<Instruction[]> {
  const raw = JSON.parse(await readFile(path.join(DEMO_DIR, id, RETOUCHES_FILE), 'utf8')) as unknown
  if (!Array.isArray(raw)) throw new Error(`${id}/${RETOUCHES_FILE} : tableau attendu.`)
  return raw.map((entry: Partial<Instruction>, i) => {
    if (typeof entry.id !== 'string' || typeof entry.instruction !== 'string' || typeof entry.page !== 'string') {
      throw new Error(`${id}/${RETOUCHES_FILE} : entrée n° ${i + 1} sans id, instruction ou page.`)
    }
    return { id: entry.id, instruction: entry.instruction, page: entry.page }
  })
}

async function main(argv: string[]): Promise<void> {
  const args = parseArgs(argv)
  const settings = loadLlmSettings(process.env, os.homedir())
  if (!settings) {
    throw new Error('Aucun modèle LLM configuré (APIVOLT_LLM_MODEL ou ~/.apivolt/settings.json) : rien n’est généré.')
  }
  const llm = createLlmClient(settings)
  const store = new ProjectStore(DEMO_DIR, { readOnly: true })
  const ids = args.project ? [args.project] : (await store.list()).map((p) => p.id)
  let failed = false

  for (const id of ids) {
    const project = await store.get(id)
    const results: PreparedRetouche[] = []
    let projectOk = true
    for (const item of await readInstructions(id)) {
      console.log(`${id} / ${item.id} : « ${item.instruction} »…`)
      const result = await retouchConfig(
        { spec: project.spec, config: project.config, instruction: item.instruction, page: item.page },
        llm,
      )
      if (!result.ok) {
        console.error(`  refusée : ${result.errors.join(' ; ')}`)
        projectOk = false
        continue
      }
      const checked = checkRetouche({ ...item, config: result.config }, project)
      if (!checked.ok) {
        console.error(`  invalide pour la démo : ${checked.error}`)
        projectOk = false
        continue
      }
      results.push(checked.value)
    }
    if (!projectOk) {
      failed = true
      console.error(`${id} : ${RETOUCHES_FILE} laissé tel quel (au moins une retouche invalide).`)
    } else if (args.dryRun) {
      console.log(`${id} : ${results.length} retouche(s) valides (--dry-run : rien d'écrit).`)
    } else {
      await writeFile(path.join(DEMO_DIR, id, RETOUCHES_FILE), `${JSON.stringify(results, null, 2)}\n`)
      console.log(`${id} : ${RETOUCHES_FILE} écrit (${results.length} retouches) — relisez le diff avant de commiter.`)
    }
  }
  if (failed) process.exitCode = 1
}

main(process.argv.slice(2)).catch((err: unknown) => {
  console.error(`Erreur : ${err instanceof Error ? err.message : String(err)}`)
  process.exit(1)
})
