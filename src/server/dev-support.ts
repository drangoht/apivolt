import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

// Partagé par `npm run dev` (src/server/dev.ts) et vite.config.ts : une seule source pour le port et le jeton.

/** Port du serveur de développement (`APIVOLT_PORT`), distinct du 4317 de la CLI pour pouvoir lancer les deux. */
export const DEV_DEFAULT_PORT = 8787
export const VITE_DEV_PORT = 5173

export function devPort(env: Readonly<Record<string, string | undefined>>): number {
  const raw = env.APIVOLT_PORT
  if (raw === undefined || raw === '') return DEV_DEFAULT_PORT
  const port = Number(raw)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`APIVOLT_PORT invalide : "${raw}"`)
  return port
}

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,}$/

/**
 * Jeton de développement aléatoire, créé au premier lancement dans `node_modules/.cache/apivolt/dev-token` (hors
 * dépôt) puis réutilisé : il survit aux redémarrages de `tsx watch`, et le proxy Vite le lit pour l'ajouter aux
 * requêtes `/api` venues de l'interface de développement.
 */
export function devToken(repoRoot: string): string {
  const file = path.join(repoRoot, 'node_modules', '.cache', 'apivolt', 'dev-token')
  const read = () => {
    try {
      const value = readFileSync(file, 'utf8').trim()
      return TOKEN_PATTERN.test(value) ? value : undefined
    } catch {
      return undefined
    }
  }
  const existing = read()
  if (existing) return existing
  mkdirSync(path.dirname(file), { recursive: true })
  const token = randomBytes(24).toString('base64url')
  try {
    // `wx` : si l'autre processus (Vite ou serveur) l'a créé entre-temps, on garde le sien.
    writeFileSync(file, token, { flag: 'wx', mode: 0o600 })
    return token
  } catch {
    const raced = read()
    if (raced) return raced
    writeFileSync(file, token, { mode: 0o600 })
    return token
  }
}
