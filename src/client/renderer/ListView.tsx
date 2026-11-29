import { useState, type KeyboardEvent, type MouseEvent } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import type { ListPage } from '../../shared/config-schema.js'
import { evaluateAll, evaluatePath } from '../../shared/json-path.js'
import { isReadOperation } from '../../shared/operations.js'
import { useOperation } from '../api.js'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../components/ui/table.js'
import { useProjectContext } from '../project-context.js'
import { FieldValue } from './FieldValue.js'
import { MissingParamsForm } from './MissingParamsForm.js'
import { OperationResult } from './OperationResult.js'
import { Pagination } from './Pagination.js'
import { paginationLinks, paginationQuery, withCursor } from './pagination-state.js'
import { paramValue, readPathParams } from './params.js'
import { WriteOperationRefused } from './WriteOperationRefused.js'
import { sortRows } from './sort-rows.js'

/** Lignes désignées par `items` : `$.results` (un tableau) ou `$.results[*]` (ses éléments). */
function rowsOf(body: unknown, itemsPath: string): unknown[] {
  const all = evaluateAll(body, itemsPath)
  return all.length === 1 && Array.isArray(all[0]) ? all[0] : all
}

/** URL du détail pour une ligne, ou `undefined` si un paramètre n'est pas une valeur simple. */
function rowHref(projectId: string, rowLink: NonNullable<ListPage['rowLink']>, row: unknown): string | undefined {
  const search = new URLSearchParams()
  for (const [name, path] of Object.entries(rowLink.params)) {
    const value = paramValue(evaluatePath(row, path))
    if (value === undefined) return undefined
    search.set(name, value)
  }
  const query = search.toString()
  return `/p/${encodeURIComponent(projectId)}/${encodeURIComponent(rowLink.page)}${query ? `?${query}` : ''}`
}

export function ListView({ page }: { page: ListPage }) {
  // Appelée dès l'affichage : jamais une écriture, même si la config le demande.
  if (!isReadOperation(page.operation)) return <WriteOperationRefused operation={page.operation} />
  return <ListContent page={page} />
}

function ListContent({ page }: { page: ListPage }) {
  const { projectId, config, credential } = useProjectContext()
  const [searchParams, setSearchParams] = useSearchParams()
  const navigate = useNavigate()
  // Curseurs des pages déjà parcourues (le dernier est celui de la page précédente ; '' = première page).
  const [cursorStack, setCursorStack] = useState<string[]>([])
  const { values, missing } = readPathParams(page.operation, searchParams)
  const pageQuery = paginationQuery(page.pagination, searchParams)
  const query = useOperation(projectId, page.operation, {
    ...(Object.keys(values).length > 0 ? { pathParams: values } : {}),
    ...(pageQuery ? { query: pageQuery } : {}),
    ...(config.auth.type !== 'none' && credential !== undefined ? { credential } : {}),
    enabled: missing.length === 0,
  })

  if (missing.length > 0) return <MissingParamsForm names={missing} />

  return (
    <OperationResult query={query}>
      {(body) => {
        const rows = sortRows(rowsOf(body, page.items), page.sort)
        const total = page.total ? paramValue(evaluatePath(body, page.total)) : undefined
        const numericTotal = total !== undefined && Number.isFinite(Number(total)) ? Number(total) : undefined
        const links = page.pagination
          ? paginationLinks({
              pagination: page.pagination,
              search: searchParams,
              body,
              rowCount: rows.length,
              total: numericTotal,
              baseUrl: config.api.baseUrl,
              operationPath: page.operation.slice(page.operation.indexOf(' ') + 1),
            })
          : undefined
        const isCursor = page.pagination?.style === 'cursor'
        const goNext = () => {
          if (!links?.next) return
          if (isCursor) setCursorStack((stack) => [...stack, links.currentCursor ?? ''])
          setSearchParams(links.next)
        }
        const goPrevious = () => {
          if (isCursor) {
            const previous = cursorStack.at(-1)
            if (previous === undefined) return
            setCursorStack((stack) => stack.slice(0, -1))
            setSearchParams(withCursor(searchParams, previous))
          } else if (links?.previous) {
            setSearchParams(links.previous)
          }
        }
        const pager =
          page.pagination && links ? (
            <Pagination
              showPrevious={links.hasPrevious}
              canPrevious={isCursor ? cursorStack.length > 0 : links.previous !== undefined}
              canNext={links.next !== undefined}
              onPrevious={goPrevious}
              onNext={goNext}
              summary={links.summary}
            />
          ) : null
        if (rows.length === 0) {
          return (
            <div className="space-y-3">
              <p className="py-8 text-center text-sm text-muted-foreground">Aucun élément.</p>
              {pager}
            </div>
          )
        }
        return (
          <div className="space-y-3">
            <div className="rounded-lg border bg-card">
              <Table>
                <TableHeader>
                  <TableRow>
                    {page.columns.map((column, i) => (
                      <TableHead key={i}>{column.label}</TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((row, rowIndex) => {
                    const href = page.rowLink ? rowHref(projectId, page.rowLink, row) : undefined
                    const open = (event: MouseEvent | KeyboardEvent) => {
                      // Un lien dans une cellule garde son propre comportement.
                      if (event.target instanceof Element && event.target.closest('a')) return
                      if (href) void navigate(href)
                    }
                    const interactive = href
                      ? {
                          onClick: open,
                          onKeyDown: (e: KeyboardEvent) => {
                            if (e.key === 'Enter') open(e)
                          },
                          tabIndex: 0,
                          className: 'cursor-pointer focus-visible:bg-muted focus-visible:outline-none',
                        }
                      : {}
                    return (
                      <TableRow key={rowIndex} {...interactive}>
                        {page.columns.map((column, i) => (
                          <TableCell key={i}>
                            <FieldValue
                              value={evaluatePath(row, column.field)}
                              format={column.format}
                              label={column.label}
                              {...(column.badgeColors ? { badgeColors: column.badgeColors } : {})}
                            />
                          </TableCell>
                        ))}
                      </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
            </div>
            <p className="text-xs text-muted-foreground">
              {rows.length} élément{rows.length > 1 ? 's' : ''} affiché{rows.length > 1 ? 's' : ''}
              {total !== undefined ? ` sur ${total}` : ''}
            </p>
            {pager}
          </div>
        )
      }}
    </OperationResult>
  )
}
