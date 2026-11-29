import type { Page } from '../../shared/config-schema.js'
import { DetailView } from './DetailView.js'
import { ListView } from './ListView.js'

/** Choisit le rendu selon le type de page déclaré dans la config. */
export function PageView({ page }: { page: Page }) {
  switch (page.type) {
    case 'list':
      return <ListView page={page} />
    case 'detail':
      return <DetailView page={page} />
    case 'form':
    case 'action':
      return (
        <p className="rounded-lg border bg-card p-6 text-sm text-muted-foreground">
          Les pages de type « {page.type === 'form' ? 'formulaire' : 'action'} » ne sont pas encore prises en charge.
        </p>
      )
  }
}
