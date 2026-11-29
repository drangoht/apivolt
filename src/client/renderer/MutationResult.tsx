import { OperationResult, type OperationState } from './OperationResult.js'

type Props = {
  mutation: OperationState & { isIdle: boolean }
  successMessage: string
}

/** Résultat d'une écriture (formulaire, action) : rien tant qu'elle n'a pas été lancée, puis message et réponse. */
export function MutationResult({ mutation, successMessage }: Props) {
  if (mutation.isIdle) return null
  return (
    <OperationResult query={mutation}>
      {(body) => {
        const text = typeof body === 'string' ? body : body === undefined || body === null ? '' : (JSON.stringify(body, null, 2) ?? '')
        return (
          <div role="status" className="space-y-2 rounded-lg border border-green-200 bg-green-50 p-4 text-sm text-green-900">
            <p className="font-semibold">{successMessage}</p>
            {text !== '' && (
              <pre className="max-h-60 overflow-auto rounded bg-white/70 p-3 font-mono text-xs whitespace-pre-wrap break-words">
                {text}
              </pre>
            )}
          </div>
        )
      }}
    </OperationResult>
  )
}
