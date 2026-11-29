import { Button } from '../components/ui/button.js'

type Props = {
  canPrevious: boolean
  canNext: boolean
  /** `false` : pas de bouton Précédent (nextUrl). */
  showPrevious: boolean
  onPrevious: () => void
  onNext: () => void
  summary?: string | undefined
}

export function Pagination({ canPrevious, canNext, showPrevious, onPrevious, onNext, summary }: Props) {
  return (
    <nav aria-label="Pagination" className="flex items-center gap-2">
      {showPrevious && (
        <Button variant="outline" size="sm" disabled={!canPrevious} onClick={onPrevious}>
          Précédent
        </Button>
      )}
      <Button variant="outline" size="sm" disabled={!canNext} onClick={onNext}>
        Suivant
      </Button>
      {summary && <span className="text-xs text-muted-foreground">{summary}</span>}
    </nav>
  )
}
