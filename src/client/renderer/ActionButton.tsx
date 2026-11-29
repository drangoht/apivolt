import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { useSearchParams } from 'react-router'
import type { ActionPage } from '../../shared/config-schema.js'
import { api } from '../api.js'
import { ConfirmDialog } from '../components/ConfirmDialog.js'
import { Button } from '../components/ui/button.js'
import { useProjectContext } from '../project-context.js'
import { MissingParamsForm } from './MissingParamsForm.js'
import { MutationResult } from './MutationResult.js'
import { readPathParams } from './params.js'

export function ActionButton({ page }: { page: ActionPage }) {
  const { projectId, config, credential } = useProjectContext()
  const [searchParams] = useSearchParams()
  const [confirming, setConfirming] = useState(false)
  const { values, missing } = readPathParams(page.operation, searchParams)
  // Une suppression demande toujours confirmation, quelle que soit la config.
  const needsConfirmation = page.confirm || page.operation.startsWith('DELETE ')

  const mutation = useMutation({
    mutationFn: () =>
      api.relay({
        projectId,
        operation: page.operation,
        ...(Object.keys(values).length > 0 ? { pathParams: values } : {}),
        ...(config.auth.type !== 'none' && credential !== undefined ? { credential } : {}),
      }),
  })

  if (missing.length > 0) return <MissingParamsForm names={missing} />

  return (
    <div className="max-w-xl space-y-4">
      <Button
        variant={needsConfirmation ? 'destructive' : 'default'}
        disabled={mutation.isPending}
        onClick={() => (needsConfirmation ? setConfirming(true) : mutation.mutate())}
      >
        {page.label}
      </Button>
      {confirming && (
        <ConfirmDialog
          title="Confirmer l’action"
          message={`Lancer « ${page.label} » (${page.operation}) ? Cette action peut être irréversible.`}
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            setConfirming(false)
            mutation.mutate()
          }}
        />
      )}
      <MutationResult mutation={mutation} successMessage="Action effectuée." />
    </div>
  )
}
