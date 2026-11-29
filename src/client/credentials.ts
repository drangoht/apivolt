// Identifiants des API cibles : stockage local du navigateur, par projet (conception §5.6). Jamais envoyés ailleurs
// qu'au relais, jamais écrits dans les fichiers projet.

const PREFIX = 'apivolt:cred:'

function key(projectId: string): string {
  return PREFIX + projectId
}

/** `localStorage` peut être indisponible (navigation privée stricte, stockage bloqué) : on se rabat sur « absent ». */
function storage(): Storage | undefined {
  try {
    return globalThis.localStorage
  } catch {
    return undefined
  }
}

export const credentials = {
  get(projectId: string): string | undefined {
    try {
      return storage()?.getItem(key(projectId)) ?? undefined
    } catch {
      return undefined
    }
  },
  set(projectId: string, value: string): void {
    try {
      storage()?.setItem(key(projectId), value)
    } catch {
      // Stockage plein ou refusé : l'identifiant reste valable pour la session en cours (état React).
    }
  },
  forget(projectId: string): void {
    try {
      storage()?.removeItem(key(projectId))
    } catch {
      // Rien à faire.
    }
  },
}
