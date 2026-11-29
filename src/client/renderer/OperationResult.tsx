import type { ReactNode } from 'react'
import { isRelayError, type RelayResult } from '../../shared/relay.js'
import { ApiError } from '../api.js'
import { ErrorAlert } from '../components/ErrorAlert.js'
import { errorLines } from '../errors.js'
import { toText } from './FieldValue.js'

const EXCERPT_MAX = 500

function excerpt(body: unknown): string {
  const text = typeof body === 'string' ? body : (JSON.stringify(body, null, 2) ?? toText(body))
  return text.length > EXCERPT_MAX ? `${text.slice(0, EXCERPT_MAX)}…` : text
}

/** Forme commune à un résultat de `useQuery` et de `useMutation`. */
export type OperationState = {
  isPending: boolean
  isError: boolean
  error: unknown
  data: RelayResult | undefined
}

type Props = {
  query: OperationState
  /** Corps JSON (ou texte) d'une réponse 2xx de l'API cible. */
  children: (body: unknown) => ReactNode
}

/** États communs d'un appel au relais : chargement, erreur du serveur, du relais ou de l'API cible, puis rendu. */
export function OperationResult({ query, children }: Props) {
  if (query.isPending) {
    return <p className="py-8 text-center text-sm text-muted-foreground">Chargement…</p>
  }
  if (query.isError) {
    const unreachable = query.error instanceof ApiError && query.error.status === 0
    return (
      <ErrorAlert
        title={unreachable ? 'Serveur injoignable' : 'Appel refusé par Apivolt'}
        lines={errorLines(query.error)}
      />
    )
  }
  const result = query.data
  if (!result) return null
  if (isRelayError(result)) {
    return <ErrorAlert title={`Échec du relais (${result.error})`} lines={result.message ? [result.message] : []} />
  }
  if (result.status >= 300 && result.status < 400) {
    const lines = result.location ? [`Redirection vers : ${result.location}`] : []
    return <ErrorAlert title={`L’API a répondu par une redirection (statut ${result.status})`} lines={lines} />
  }
  if (result.status >= 400 || result.status < 200) {
    return <ErrorAlert title={`L’API a répondu avec le statut ${result.status}`} excerpt={excerpt(result.body)} />
  }
  return <>{children(result.body)}</>
}
