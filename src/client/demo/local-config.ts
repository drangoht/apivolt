import { useMemo, useSyncExternalStore } from 'react'
import { parseConfig, type ApivoltConfig } from '../../shared/config-schema.js'

// Config effective du projet de démo, gardée dans le navigateur (sessionStorage) : la pile des retouches appliquées
// au-dessus de la config du serveur. Rien n'est écrit côté serveur.

const key = (projectId: string) => `apivolt:demo:${projectId}`
const listeners = new Set<() => void>()
const notify = () => listeners.forEach((l) => l())

function readRaw(projectId: string): string | null {
  try {
    return sessionStorage.getItem(key(projectId))
  } catch {
    return null
  }
}

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** Pile lue et validée ; toute donnée illisible ou invalide est ignorée (pile vide). */
function parseStack(raw: string | null, base?: ApivoltConfig): ApivoltConfig[] {
  if (raw === null) return []
  try {
    const json: unknown = JSON.parse(raw)
    const stack = typeof json === 'object' && json !== null ? (json as { stack?: unknown }).stack : undefined
    if (!Array.isArray(stack)) return []
    const configs: ApivoltConfig[] = []
    for (const item of stack) {
      const parsed = parseConfig(item)
      if (!parsed.ok) return []
      // Défense en profondeur : une retouche ne change ni `api` ni `auth`.
      if (base && (!sameJson(parsed.config.api, base.api) || !sameJson(parsed.config.auth, base.auth))) return []
      configs.push(parsed.config)
    }
    return configs
  } catch {
    return []
  }
}

function write(projectId: string, stack: ApivoltConfig[]) {
  try {
    if (stack.length === 0) sessionStorage.removeItem(key(projectId))
    else sessionStorage.setItem(key(projectId), JSON.stringify({ stack }))
  } catch {
    // stockage indisponible : la retouche ne durera pas
  }
  notify()
}

export const demoConfig = {
  /** Config à afficher : sommet de la pile, sinon la base (même objet). */
  effective(projectId: string, base: ApivoltConfig): ApivoltConfig {
    return parseStack(readRaw(projectId), base).at(-1) ?? base
  },
  canUndo(projectId: string): boolean {
    return parseStack(readRaw(projectId)).length > 0
  },
  /** Remplace la config courante par `config` (la retouche préparée remplace les précédentes dans l'affichage). */
  apply(projectId: string, config: ApivoltConfig) {
    write(projectId, [...parseStack(readRaw(projectId)), config])
  },
  /** Revient à la config précédente ; jamais en dessous de la base. */
  undo(projectId: string) {
    write(projectId, parseStack(readRaw(projectId)).slice(0, -1))
  },
  reset(projectId: string) {
    write(projectId, [])
  },
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  window.addEventListener('storage', listener)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', listener)
  }
}

/** Texte brut stocké (primitif : stable pour React) ; le parse se fait au rendu. */
export function useDemoRaw(projectId: string): string | null {
  return useSyncExternalStore(
    subscribe,
    () => readRaw(projectId),
    () => null,
  )
}

/** Config effective du projet de démo, rafraîchie à chaque retouche. */
export function useEffectiveConfig(projectId: string, base: ApivoltConfig): ApivoltConfig {
  const raw = useDemoRaw(projectId)
  return useMemo(() => parseStack(raw, base).at(-1) ?? base, [raw, base])
}
