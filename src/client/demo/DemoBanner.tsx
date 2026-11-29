import { useAppMode } from '../api.js'

export const REPO_URL = 'https://github.com/drangoht/ApiToAppGenerator'

/** Bandeau fin en mode démo, sur toutes les pages. */
export function DemoBanner() {
  const mode = useAppMode()
  if (mode.state !== 'demo') return null
  return (
    <div role="note" className="border-b bg-primary px-4 py-1.5 text-center text-xs text-primary-foreground">
      Démo — Apivolt s’installe chez vous en une commande : <code className="font-mono">npx apivolt</code>
      {' · '}
      <a href={REPO_URL} target="_blank" rel="noopener noreferrer" className="font-medium underline">
        Voir le dépôt
      </a>
    </div>
  )
}
