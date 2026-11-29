import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { ApiError, api, useHistory } from '../api.js'
import { ConfirmDialog } from '../components/ConfirmDialog.js'
import { ErrorAlert } from '../components/ErrorAlert.js'
import { Button } from '../components/ui/button.js'
import { credentials } from '../credentials.js'
import { errorLines } from '../errors.js'
import { formatVersionName } from '../version-date.js'

type Props = {
  projectId: string
  onClose: () => void
  /** Appelé après une restauration qui change l'hôte ou l'authentification : l'identifiant mémorisé est oublié. */
  onHostChanged: () => void
}

/** Le serveur refuse une version qui touche `api`/`auth` sans l'en-tête `X-Apivolt-Manual`. */
function needsManual(error: unknown): boolean {
  return error instanceof ApiError && error.status === 400 && error.message.includes('X-Apivolt-Manual')
}

export function HistoryPanel({ projectId, onClose, onHostChanged }: Props) {
  const queryClient = useQueryClient()
  const history = useHistory(projectId)
  const [pending, setPending] = useState<string | undefined>()
  const [target, setTarget] = useState<string | undefined>()

  const restore = useMutation({
    mutationFn: ({ version, manual }: { version: string; manual: boolean }) =>
      api.restore(projectId, version, { manual }),
    onSuccess: async (_data, { manual }) => {
      if (manual) {
        // Hôte ou authentification potentiellement différents : l'identifiant ne doit pas partir vers un autre serveur.
        credentials.forget(projectId)
        queryClient.removeQueries({ queryKey: ['relay', projectId] })
        onHostChanged()
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['project', projectId] }),
        queryClient.invalidateQueries({ queryKey: ['history', projectId] }),
      ])
      onClose()
    },
  })

  function confirm() {
    if (target === undefined) return
    setPending(target)
    setTarget(undefined)
    restore.mutate({ version: target, manual: false })
  }

  return (
    <section className="max-w-xl space-y-4 rounded-lg border bg-card p-6">
      <h2 className="text-xl font-semibold">Historique des versions</h2>

      {history.isPending && <p className="text-sm text-muted-foreground">Chargement de l’historique…</p>}
      {history.isError && <ErrorAlert title="Historique indisponible" lines={errorLines(history.error)} />}
      {history.data && history.data.versions.length === 0 && (
        <p className="text-sm text-muted-foreground">Aucune version précédente : elles apparaissent à chaque modification.</p>
      )}
      {history.data && history.data.versions.length > 0 && (
        <ul className="divide-y rounded-md border">
          {history.data.versions.map((version) => (
            <li key={version} className="flex items-center justify-between gap-3 px-3 py-2">
              <span className="text-sm">{formatVersionName(version)}</span>
              <Button variant="outline" size="sm" disabled={restore.isPending} onClick={() => setTarget(version)}>
                Restaurer
              </Button>
            </li>
          ))}
        </ul>
      )}

      {restore.isError &&
        (needsManual(restore.error) && pending !== undefined ? (
          <div className="space-y-3">
            <ErrorAlert title="Restauration refusée" lines={errorLines(restore.error)} />
            <p className="text-sm">
              Cette version change l’hôte de l’API ou l’authentification. Vous pouvez la restaurer explicitement ; l’identifiant
              mémorisé sera alors oublié.
            </p>
            <Button variant="destructive" size="sm" onClick={() => restore.mutate({ version: pending, manual: true })}>
              Restaurer quand même (change l’hôte ou l’authentification)
            </Button>
          </div>
        ) : (
          <ErrorAlert title="Restauration impossible" lines={errorLines(restore.error)} />
        ))}

      <Button variant="outline" size="sm" onClick={onClose}>
        Fermer
      </Button>

      {target !== undefined && (
        <ConfirmDialog
          title="Restaurer cette version ?"
          message={`La configuration actuelle sera remplacée par celle du ${formatVersionName(target)} (elle reste dans l’historique).`}
          confirmLabel="Restaurer"
          onConfirm={confirm}
          onCancel={() => setTarget(undefined)}
        />
      )}
    </section>
  )
}
