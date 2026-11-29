import { useState, type SyntheticEvent } from 'react'
import { useNavigate } from 'react-router'
import type { ApivoltConfig } from '../../shared/config-schema.js'
import { useRetouches, type PreparedRetouche } from '../api.js'
import { ErrorAlert } from '../components/ErrorAlert.js'
import { Button } from '../components/ui/button.js'
import { errorLines } from '../errors.js'
import { ProjectProvider } from '../project-context.js'
import { ConfigDiff } from '../renderer/ConfigDiff.js'
import { PageView } from '../renderer/PageView.js'
import { pageTitle } from '../renderer/page-title.js'
import { REPO_URL } from './DemoBanner.js'
import { demoConfig, useDemoRaw } from './local-config.js'

type Props = {
  projectId: string
  /** Config actuellement affichée (de base ou déjà retouchée). */
  config: ApivoltConfig
  onClose: () => void
}

/** Aperçu inerte : aucun clic ni touche n'atteint les liens ou lignes cliquables. */
function swallow(event: SyntheticEvent) {
  event.preventDefault()
  event.stopPropagation()
}

/** Démo : consignes préparées, appliquées dans le navigateur seulement (aucune écriture, aucun modèle). */
export function PreparedRetouches({ projectId, config, onClose }: Props) {
  const retouches = useRetouches(projectId)
  const navigate = useNavigate()
  useDemoRaw(projectId) // re-rendu quand la pile change (bouton « Annuler »)
  const [selectedId, setSelectedId] = useState<string | undefined>()
  const selected: PreparedRetouche | undefined = retouches.data?.find((r) => r.id === selectedId)
  const previewPage = selected?.config.pages.find((p) => p.id === selected.page)

  function apply(retouche: PreparedRetouche) {
    demoConfig.apply(projectId, retouche.config)
    onClose()
    void navigate(`/p/${encodeURIComponent(projectId)}/${encodeURIComponent(retouche.page)}`)
  }

  return (
    <section className="max-w-3xl space-y-4 rounded-lg border bg-card p-6">
      <h2 className="text-xl font-semibold">Retouches préparées</h2>
      <p className="text-sm text-muted-foreground">
        Choisissez une consigne : l’aperçu montre le résultat, rien n’est enregistré sur le serveur. Appliquer une
        retouche remplace les retouches précédentes.
      </p>

      {retouches.isPending && <p className="text-sm text-muted-foreground">Chargement…</p>}
      {retouches.isError && <ErrorAlert title="Retouches indisponibles" lines={errorLines(retouches.error)} />}
      {retouches.data && retouches.data.length === 0 && (
        <p className="text-sm text-muted-foreground">Aucune retouche préparée pour ce projet.</p>
      )}
      <ul className="space-y-2">
        {retouches.data?.map((r) => (
          <li key={r.id}>
            <Button
              variant={r.id === selectedId ? 'default' : 'outline'}
              className="h-auto w-full justify-start whitespace-normal py-2 text-left"
              aria-pressed={r.id === selectedId}
              onClick={() => setSelectedId(r.id)}
            >
              « {r.instruction} »
            </Button>
          </li>
        ))}
      </ul>

      {selected && (
        <div className="space-y-4">
          <ConfigDiff before={config} after={selected.config} />
          {previewPage && (
            <div className="space-y-2">
              <h3 className="text-sm font-semibold">Aperçu : {pageTitle(selected.config, previewPage)}</h3>
              <div className="pointer-events-none select-none rounded-md border p-4" aria-hidden="true"
                inert
                onClickCapture={swallow}
                onKeyDownCapture={swallow}
              >
                <ProjectProvider value={{ projectId, config: selected.config, credential: undefined }}>
                  <PageView key={previewPage.id} page={previewPage} />
                </ProjectProvider>
              </div>
            </div>
          )}
          <div className="flex gap-2">
            <Button onClick={() => apply(selected)}>Appliquer</Button>
            <Button variant="outline" onClick={() => setSelectedId(undefined)}>
              Refuser
            </Button>
          </div>
        </div>
      )}

      <div className="flex flex-wrap gap-2 border-t pt-4">
        <Button
          variant="outline"
          size="sm"
          disabled={!demoConfig.canUndo(projectId)}
          onClick={() => {
            demoConfig.undo(projectId)
            onClose()
          }}
        >
          Annuler la dernière retouche
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={!demoConfig.canUndo(projectId)}
          onClick={() => {
            demoConfig.reset(projectId)
            onClose()
          }}
        >
          Revenir à l’origine
        </Button>
        <Button variant="outline" size="sm" onClick={onClose}>
          Fermer
        </Button>
      </div>

      <p className="text-xs text-muted-foreground">
        Pour écrire vos propres consignes, installez Apivolt chez vous :{' '}
        <a href={REPO_URL} target="_blank" rel="noopener noreferrer" className="underline">
          {REPO_URL}
        </a>
      </p>
    </section>
  )
}
