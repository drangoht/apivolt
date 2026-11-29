import { NavLink } from 'react-router'
import type { ApivoltConfig } from '../../shared/config-schema.js'
import { cn } from '../lib/utils.js'

/** Navigation latérale tirée de `config.navigation`. */
export function ProjectSidebar({
  projectId,
  config,
  hideWrites = false,
}: {
  projectId: string
  config: ApivoltConfig
  /** Mode démo : pages d'écriture (formulaire, action) non proposées. */
  hideWrites?: boolean
}) {
  const items = config.navigation.filter((item) => {
    if (!hideWrites) return true
    const type = config.pages.find((p) => p.id === item.page)?.type
    return type !== 'form' && type !== 'action'
  })
  return (
    <nav aria-label="Pages du projet" className="flex flex-col gap-0.5 p-3">
      {items.length === 0 && <p className="px-3 py-2 text-sm text-muted-foreground">Aucune page.</p>}
      {items.map((item) => (
        <NavLink
          key={item.page}
          to={`/p/${encodeURIComponent(projectId)}/${encodeURIComponent(item.page)}`}
          className={({ isActive }) =>
            cn(
              'truncate rounded-md px-3 py-1.5 text-sm transition-colors hover:bg-accent hover:text-accent-foreground',
              isActive ? 'bg-accent font-medium text-accent-foreground' : 'text-muted-foreground',
            )
          }
          title={item.label}
        >
          {item.label}
        </NavLink>
      ))}
    </nav>
  )
}
