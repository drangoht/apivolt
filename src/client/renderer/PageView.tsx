import type { Page } from '../../shared/config-schema.js'
import { ActionButton } from './ActionButton.js'
import { DetailView } from './DetailView.js'
import { FormView } from './FormView.js'
import { ListView } from './ListView.js'

/** Choisit le rendu selon le type de page déclaré dans la config. */
export function PageView({ page }: { page: Page }) {
  switch (page.type) {
    case 'list':
      return <ListView page={page} />
    case 'detail':
      return <DetailView page={page} />
    case 'form':
      return <FormView page={page} />
    case 'action':
      return <ActionButton page={page} />
  }
}
