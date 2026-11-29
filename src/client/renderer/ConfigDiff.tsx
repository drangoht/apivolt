import type { ApivoltConfig } from '../../shared/config-schema.js'
import { diffConfigs } from './config-diff.js'

/** Changements entre deux configurations, en français. Composant pur : aucune requête, uniquement des props. */
export function ConfigDiff({ before, after }: { before: ApivoltConfig; after: ApivoltConfig }) {
  const changes = diffConfigs(before, after)
  if (changes.length === 0) {
    return <p className="text-sm text-muted-foreground">Aucun changement par rapport à la configuration actuelle.</p>
  }
  return (
    <div className="space-y-3" aria-label="Changements proposés">
      {changes.map((change) => (
        <section key={change.scope}>
          <h4 className="text-sm font-semibold">{change.scope}</h4>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm">
            {change.lines.map((line, i) => (
              <li key={i} className="break-words">
                {line}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}
