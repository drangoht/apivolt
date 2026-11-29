import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useRef, useState, type FormEvent } from 'react'
import type { ApivoltConfig } from '../../shared/config-schema.js'
import { ApiError, api, useLlmStatus } from '../api.js'
import { ErrorAlert } from '../components/ErrorAlert.js'
import { LlmSetupHelp } from '../components/LlmSetupHelp.js'
import { Button } from '../components/ui/button.js'
import { Label } from '../components/ui/label.js'
import { errorLines, providerErrorLines } from '../errors.js'
import { ProjectProvider, useProjectContext } from '../project-context.js'
import { changedPageIds } from '../renderer/config-diff.js'
import { ConfigDiff } from '../renderer/ConfigDiff.js'
import { PageView } from '../renderer/PageView.js'

type Props = {
  projectId: string
  config: ApivoltConfig
  /** Retouche limitée à cette page (identifiant). */
  page?: string
  onClose: () => void
}

const MAX_INSTRUCTION = 2000

function RetouchError({ error }: { error: unknown }) {
  if (error instanceof ApiError) {
    if (error.status === 503) return <LlmSetupHelp />
    if (error.status === 504) {
      return (
        <ErrorAlert
          title="La retouche a pris trop de temps"
          lines={[
            error.message,
            'Essayez une instruction plus précise ou limitée à une page. Avec un modèle local lent, allongez le délai (timeoutSeconds dans ~/.apivolt/settings.json).',
          ]}
        />
      )
    }
    if (error.status === 502) {
      return <ErrorAlert title="Le fournisseur du modèle a renvoyé une erreur" lines={providerErrorLines(error.message)} />
    }
    if (error.status === 422) return <ErrorAlert title="Proposition invalide" lines={[error.message, ...(error.details ?? [])]} />
  }
  return <ErrorAlert title="Retouche impossible" lines={errorLines(error)} />
}

/** Retouche par instruction : le modèle propose une config, l'utilisateur la compare puis l'applique ou la refuse. */
export function RetouchPanel({ projectId, config, page, onClose }: Props) {
  const queryClient = useQueryClient()
  const { credential } = useProjectContext()
  const status = useLlmStatus()
  const [instruction, setInstruction] = useState('')
  const controller = useRef<AbortController | null>(null)

  const propose = useMutation({
    mutationFn: (text: string) => {
      const c = new AbortController()
      controller.current = c
      return api.retouch(projectId, { instruction: text, ...(page ? { page } : {}) }, c.signal)
    },
  })
  const apply = useMutation({
    mutationFn: (next: ApivoltConfig) => api.updateConfig(projectId, next),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['project', projectId] }),
        queryClient.invalidateQueries({ queryKey: ['history', projectId] }),
      ])
      onClose()
    },
  })

  function submit(event: FormEvent) {
    event.preventDefault()
    if (instruction.trim() === '') return
    apply.reset()
    propose.mutate(instruction.trim())
  }

  function cancel() {
    controller.current?.abort()
    propose.reset()
  }

  function reject() {
    apply.reset()
    propose.reset()
  }

  const proposal = propose.data?.config
  const previewId = proposal ? (page ?? changedPageIds(config, proposal)[0]) : undefined
  const previewPage = proposal?.pages.find((p) => p.id === previewId)

  return (
    <section className="max-w-3xl space-y-4 rounded-lg border bg-card p-6">
      <h2 className="text-xl font-semibold">{page ? `Retoucher la page « ${page} »` : 'Retoucher l’application'}</h2>

      {status.isPending ? (
        <p className="text-sm text-muted-foreground">Vérification du modèle…</p>
      ) : !status.data?.available ? (
        <LlmSetupHelp />
      ) : proposal ? (
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">
            Proposition du modèle : rien n’est enregistré tant que vous n’appliquez pas.
          </p>
          <ConfigDiff before={config} after={proposal} />
          {previewPage && (
            <div className="space-y-2">
              <h3 className="text-sm font-semibold">Aperçu de la page « {previewPage.id} »</h3>
              <div className="rounded-md border p-4">
                <ProjectProvider value={{ projectId, config: proposal, credential }}>
                  <PageView key={previewPage.id} page={previewPage} />
                </ProjectProvider>
              </div>
            </div>
          )}
          {apply.isError && <ErrorAlert title="Enregistrement refusé" lines={errorLines(apply.error)} />}
          <div className="flex gap-2">
            <Button onClick={() => apply.mutate(proposal)} disabled={apply.isPending}>
              Appliquer
            </Button>
            <Button variant="outline" onClick={reject} disabled={apply.isPending}>
              Refuser
            </Button>
          </div>
        </div>
      ) : propose.isPending ? (
        <div className="space-y-3" role="status">
          <p className="text-sm">Le modèle prépare une proposition… Cela peut prendre jusqu’à trois minutes.</p>
          <Button variant="outline" onClick={cancel}>
            Annuler
          </Button>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-3">
          <div className="space-y-2">
            <Label htmlFor="retouch-instruction">Instruction</Label>
            <textarea
              id="retouch-instruction"
              value={instruction}
              maxLength={MAX_INSTRUCTION}
              rows={4}
              placeholder="Ex. : affiche le prix en premier et renomme « Nom » en « Produit »."
              onChange={(e) => setInstruction(e.target.value)}
              className="flex w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            />
            <p className="text-xs text-muted-foreground">
              {instruction.length} / {MAX_INSTRUCTION}
              {status.data.model ? ` · modèle : ${status.data.model}` : ''}
            </p>
          </div>
          {propose.isError && <RetouchError error={propose.error} />}
          <Button type="submit" disabled={instruction.trim() === ''}>
            Proposer
          </Button>
        </form>
      )}

      <div>
        <Button variant="outline" size="sm" onClick={onClose}>
          Fermer
        </Button>
      </div>
    </section>
  )
}
