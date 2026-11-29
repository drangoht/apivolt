import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Link, Navigate, useParams } from 'react-router'
import type { ApivoltConfig } from '../../shared/config-schema.js'
import { useAppMode, useProject } from '../api.js'
import { CredentialForm } from '../components/CredentialForm.js'
import { ErrorAlert } from '../components/ErrorAlert.js'
import { ProjectSidebar } from '../components/ProjectSidebar.js'
import { Button } from '../components/ui/button.js'
import { credentials } from '../credentials.js'
import { errorLines } from '../errors.js'
import { PreparedRetouches } from '../demo/PreparedRetouches.js'
import { useEffectiveConfig } from '../demo/local-config.js'
import { ProjectProvider } from '../project-context.js'
import { PageView } from '../renderer/PageView.js'
import { pageTitle } from '../renderer/page-title.js'
import { HistoryPanel } from './HistoryPanel.js'
import { ProjectSettings } from './ProjectSettings.js'
import { RetouchPanel } from './RetouchPanel.js'

const AUTH_LABELS: Record<ApivoltConfig['auth']['type'], string> = {
  none: 'Sans authentification',
  bearer: 'Jeton',
  basic: 'Basic',
  apiKey: 'Clé d’API',
}

export function ProjectPage() {
  const { id = '' } = useParams()
  // Une clé par projet : l'identifiant mémorisé est relu à chaque changement de projet.
  return <ProjectShell key={id} projectId={id} />
}

function BackLink() {
  return (
    <Link to="/" className="text-sm text-muted-foreground hover:text-foreground">
      ← Projets
    </Link>
  )
}

function ProjectShell({ projectId }: { projectId: string }) {
  const project = useProject(projectId)
  const mode = useAppMode()

  if (project.isPending || mode.state === 'loading') {
    return <p className="p-8 text-center text-sm text-muted-foreground">Chargement du projet…</p>
  }
  if (project.isError) {
    return (
      <main className="mx-auto max-w-3xl space-y-4 p-8">
        <BackLink />
        <ErrorAlert title="Impossible d’ouvrir ce projet" lines={errorLines(project.error)} />
      </main>
    )
  }
  if (mode.state === 'error') {
    return (
      <main className="mx-auto max-w-3xl space-y-4 p-8">
        <BackLink />
        <ErrorAlert title="Mode de l’application indéterminé" lines={errorLines(mode.error)} />
        <Button onClick={mode.retry}>Réessayer</Button>
      </main>
    )
  }
  return <ProjectBody projectId={projectId} serverConfig={project.data.config} demo={mode.state === 'demo'} />
}

function ProjectBody({ projectId, serverConfig, demo }: { projectId: string; serverConfig: ApivoltConfig; demo: boolean }) {
  const { pageId } = useParams()
  // En démo, la config affichée est celle du serveur plus les retouches appliquées dans le navigateur.
  const effective = useEffectiveConfig(projectId, serverConfig)
  const config = demo ? effective : serverConfig
  const queryClient = useQueryClient()
  const [credential, setCredential] = useState(() => credentials.get(projectId))
  const [panel, setPanel] = useState<'settings' | 'retouch' | 'history' | undefined>()
  const [retouchPage, setRetouchPage] = useState<string | undefined>()

  const needsCredential = config.auth.type !== 'none'
  const effectiveCredential = needsCredential ? credential : undefined

  if (pageId === undefined) {
    const first = config.navigation[0]?.page ?? config.pages[0]?.id
    if (first) return <Navigate to={`/p/${encodeURIComponent(projectId)}/${encodeURIComponent(first)}`} replace />
  }
  const page = pageId === undefined ? undefined : config.pages.find((p) => p.id === pageId)
  const title = page ? pageTitle(config, page) : pageId

  function saveCredential(value: string) {
    credentials.set(projectId, value)
    setCredential(value)
    // La clé des requêtes ne contient pas l'identifiant : tout résultat obtenu avec un autre est écarté.
    queryClient.removeQueries({ queryKey: ['relay', projectId] })
  }

  function openRetouch(target: string | undefined) {
    setRetouchPage(target)
    setPanel('retouch')
  }

  function forgetCredential() {
    credentials.forget(projectId)
    setCredential(undefined)
    queryClient.removeQueries({ queryKey: ['relay', projectId] })
  }

  const pageContent = page && demo && (page.type === 'form' || page.type === 'action') ? (
    <ErrorAlert title="Action non disponible dans la démo" lines={['Cette page envoie des données à l’API : elle est désactivée dans la démo.']} />
  ) : page ? (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <h2 className="text-xl font-semibold">{title}</h2>
        {!demo && (
          <Button variant="outline" size="sm" onClick={() => openRetouch(page.id)}>
            Retoucher cette page
          </Button>
        )}
      </div>
      <PageView key={page.id} page={page} />
    </div>
  ) : (
    <ErrorAlert
      title="Page introuvable"
      lines={[pageId ? `Aucune page « ${pageId} » dans ce projet.` : 'Ce projet ne déclare aucune page.']}
    />
  )

  return (
    <ProjectProvider value={{ projectId, config, credential: effectiveCredential }}>
      <div className="flex h-screen flex-col">
        <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b bg-card px-6 py-3">
          <BackLink />
          <h1 className="text-lg font-semibold">{config.name}</h1>
          <span className="rounded-md bg-muted px-2 py-0.5 text-xs text-muted-foreground">
            {AUTH_LABELS[config.auth.type]}
          </span>
          <div className="ml-auto flex gap-2">
            {demo ? (
              <Button variant="outline" size="sm" onClick={() => setPanel((p) => (p === 'retouch' ? undefined : 'retouch'))}>
                Retouches préparées
              </Button>
            ) : (
              <>
                <Button variant="outline" size="sm" onClick={() => openRetouch(undefined)}>
                  Retoucher
                </Button>
                <Button variant="outline" size="sm" onClick={() => setPanel((p) => (p === 'history' ? undefined : 'history'))}>
                  Historique
                </Button>
                <Button variant="outline" size="sm" onClick={() => setPanel((p) => (p === 'settings' ? undefined : 'settings'))}>
                  Réglages
                </Button>
              </>
            )}
            {!demo && needsCredential && credential !== undefined && (
              <Button variant="outline" size="sm" onClick={forgetCredential}>
                Oublier l’identifiant
              </Button>
            )}
          </div>
        </header>
        <div className="flex min-h-0 flex-1">
          <aside className="w-64 shrink-0 overflow-y-auto border-r bg-muted/30">
            <ProjectSidebar projectId={projectId} config={config} hideWrites={demo} />
          </aside>
          <main className="min-w-0 flex-1 overflow-y-auto p-6">
            {demo ? (
              panel === 'retouch' ? (
                <PreparedRetouches projectId={projectId} config={config} onClose={() => setPanel(undefined)} />
              ) : (
                pageContent
              )
            ) : panel === 'settings' ? (
              <ProjectSettings
                projectId={projectId}
                config={config}
                onClose={() => setPanel(undefined)}
                onHostChanged={() => setCredential(undefined)}
              />
            ) : panel === 'retouch' ? (
              <RetouchPanel
                projectId={projectId}
                config={config}
                {...(retouchPage ? { page: retouchPage } : {})}
                onClose={() => setPanel(undefined)}
              />
            ) : panel === 'history' ? (
              <HistoryPanel projectId={projectId} onClose={() => setPanel(undefined)} onHostChanged={() => setCredential(undefined)} />
            ) : config.auth.type !== 'none' && credential === undefined ? (
              <CredentialForm auth={config.auth} baseUrl={config.api.baseUrl} onSubmit={saveCredential} />
            ) : (
              pageContent
            )}
          </main>
        </div>
      </div>
    </ProjectProvider>
  )
}
