import { useSearchParams } from 'react-router'
import type { DetailPage, Field } from '../../shared/config-schema.js'
import { evaluateAll } from '../../shared/json-path.js'
import { isReadOperation } from '../../shared/operations.js'
import { useOperation } from '../api.js'
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card.js'
import { useProjectContext } from '../project-context.js'
import { FieldValue } from './FieldValue.js'
import { MissingParamsForm } from './MissingParamsForm.js'
import { OperationResult } from './OperationResult.js'
import { readPathParams } from './params.js'
import { WriteOperationRefused } from './WriteOperationRefused.js'

function FieldRow({ field, body }: { field: Field; body: unknown }) {
  const values = evaluateAll(body, field.field)
  const extra = field.badgeColors ? { badgeColors: field.badgeColors } : {}
  return (
    <div className="grid gap-1 py-3 sm:grid-cols-[minmax(8rem,14rem)_1fr] sm:gap-4">
      <dt className="text-sm font-medium text-muted-foreground">{field.label}</dt>
      <dd className="min-w-0 text-sm">
        {values.length <= 1 ? (
          <FieldValue value={values[0]} format={field.format} label={field.label} {...extra} />
        ) : (
          <ul className="flex flex-wrap gap-2">
            {values.map((value, i) => (
              <li key={i}>
                <FieldValue value={value} format={field.format} label={field.label} {...extra} />
              </li>
            ))}
          </ul>
        )}
      </dd>
    </div>
  )
}

export function DetailView({ page }: { page: DetailPage }) {
  // Appelée dès l'affichage : jamais une écriture, même si la config le demande.
  if (!isReadOperation(page.operation)) return <WriteOperationRefused operation={page.operation} />
  return <DetailContent page={page} />
}

function DetailContent({ page }: { page: DetailPage }) {
  const { projectId, config, credential } = useProjectContext()
  const [searchParams] = useSearchParams()
  const { values, missing } = readPathParams(page.operation, searchParams)
  const query = useOperation(projectId, page.operation, {
    ...(Object.keys(values).length > 0 ? { pathParams: values } : {}),
    ...(config.auth.type !== 'none' && credential !== undefined ? { credential } : {}),
    enabled: missing.length === 0,
  })

  if (missing.length > 0) return <MissingParamsForm names={missing} />

  return (
    <OperationResult query={query}>
      {(body) => (
        <div className="space-y-6">
          {page.sections.map((section, i) => (
            <Card key={i}>
              <CardHeader>
                <CardTitle>{section.label}</CardTitle>
              </CardHeader>
              <CardContent>
                <dl className="divide-y">
                  {section.fields.map((field, j) => (
                    <FieldRow key={j} field={field} body={body} />
                  ))}
                </dl>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </OperationResult>
  )
}
