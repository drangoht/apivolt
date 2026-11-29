import { cn } from '../lib/utils.js'

type Props = {
  title: string
  /** Lignes du message ; texte brut uniquement. */
  lines?: string[]
  /** Extrait de réponse, affiché tel quel dans un bloc préformaté. */
  excerpt?: string
  className?: string
}

export function ErrorAlert({ title, lines = [], excerpt, className }: Props) {
  return (
    <div role="alert" className={cn('rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-900', className)}>
      <p className="font-semibold">{title}</p>
      {lines.length === 1 && <p className="mt-1 break-words">{lines[0]}</p>}
      {lines.length > 1 && (
        <ul className="mt-2 list-disc space-y-1 pl-5">
          {lines.map((line, i) => (
            <li key={i} className="break-words">
              {line}
            </li>
          ))}
        </ul>
      )}
      {excerpt !== undefined && excerpt !== '' && (
        <pre className="mt-3 max-h-60 overflow-auto rounded bg-white/70 p-3 font-mono text-xs whitespace-pre-wrap break-words text-red-950">
          {excerpt}
        </pre>
      )}
    </div>
  )
}
