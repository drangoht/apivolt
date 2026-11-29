import { createContext, useContext } from 'react'
import type { ApivoltConfig } from '../shared/config-schema.js'

export type ProjectContextValue = {
  projectId: string
  config: ApivoltConfig
  /** Identifiant saisi par l'utilisateur ; `undefined` si absent ou si l'API ne demande pas d'authentification. */
  credential: string | undefined
}

const ProjectContext = createContext<ProjectContextValue | null>(null)

export const ProjectProvider = ProjectContext.Provider

export function useProjectContext(): ProjectContextValue {
  const value = useContext(ProjectContext)
  if (!value) throw new Error('useProjectContext : ProjectProvider manquant')
  return value
}
