import { useMutation } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router'
import type { FormPage } from '../../shared/config-schema.js'
import { api } from '../api.js'
import { Button } from '../components/ui/button.js'
import { Input } from '../components/ui/input.js'
import { Label } from '../components/ui/label.js'
import { useProjectContext } from '../project-context.js'
import { MissingParamsForm } from './MissingParamsForm.js'
import { MutationResult } from './MutationResult.js'
import { readPathParams } from './params.js'

type Field = FormPage['fields'][number]
type Values = Record<string, string | boolean>

const CONTROL_CLASS =
  'flex w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring'

/** Corps typé à partir des valeurs saisies, ou les erreurs de saisie. Les champs facultatifs vides sont omis. */
function buildBody(fields: Field[], values: Values): { body: Record<string, unknown>; errors: string[] } {
  const body: Record<string, unknown> = {}
  const errors: string[] = []
  for (const field of fields) {
    const raw = values[field.name]
    if (field.input === 'checkbox') {
      // Un champ facultatif décoché n'est pas envoyé (ne pas écraser la valeur du serveur).
      if (field.required || raw === true) body[field.name] = raw === true
      continue
    }
    const text = typeof raw === 'string' ? raw.trim() : ''
    if (text === '') {
      if (field.required) errors.push(`${field.label} : champ obligatoire.`)
      continue
    }
    if (field.input === 'number') {
      const n = Number(text)
      if (!Number.isFinite(n)) errors.push(`${field.label} : nombre attendu.`)
      else body[field.name] = n
    } else {
      body[field.name] = typeof raw === 'string' ? raw : text
    }
  }
  return { body, errors }
}

function FieldInput({ field, value, onChange }: { field: Field; value: string | boolean; onChange: (v: string | boolean) => void }) {
  const id = `field-${field.name}`
  const text = typeof value === 'string' ? value : ''
  switch (field.input) {
    case 'textarea':
      return <textarea id={id} rows={4} className={CONTROL_CLASS} value={text} onChange={(e) => onChange(e.target.value)} />
    case 'select':
      return (
        <select id={id} className={`${CONTROL_CLASS} h-9`} value={text} onChange={(e) => onChange(e.target.value)}>
          <option value="">—</option>
          {(field.options ?? []).map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      )
    case 'checkbox':
      return <input id={id} type="checkbox" className="size-4" checked={value === true} onChange={(e) => onChange(e.target.checked)} />
    case 'number':
      return <Input id={id} type="number" step="any" value={text} onChange={(e) => onChange(e.target.value)} />
    case 'date':
      return <Input id={id} type="date" value={text} onChange={(e) => onChange(e.target.value)} />
    case 'text':
      return <Input id={id} type="text" value={text} onChange={(e) => onChange(e.target.value)} />
  }
}

export function FormView({ page }: { page: FormPage }) {
  const { projectId, config, credential } = useProjectContext()
  const [searchParams] = useSearchParams()
  const [values, setValues] = useState<Values>({})
  const [errors, setErrors] = useState<string[]>([])
  const { values: pathParams, missing } = readPathParams(page.operation, searchParams)
  const isGet = page.operation.startsWith('GET ')

  const mutation = useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      api.relay({
        projectId,
        operation: page.operation,
        ...(Object.keys(pathParams).length > 0 ? { pathParams } : {}),
        ...(isGet
          ? { query: Object.fromEntries(Object.entries(payload).map(([k, v]) => [k, String(v)])) }
          : Object.keys(payload).length > 0
            ? { body: payload }
            : {}),
        ...(config.auth.type !== 'none' && credential !== undefined ? { credential } : {}),
      }),
  })

  if (missing.length > 0) return <MissingParamsForm names={missing} />

  function submit(event: FormEvent) {
    event.preventDefault()
    const { body, errors: found } = buildBody(page.fields, values)
    setErrors(found)
    if (found.length > 0) return
    mutation.mutate(body)
  }

  return (
    <div className="max-w-xl space-y-4">
      <form onSubmit={submit} noValidate className="space-y-4 rounded-lg border bg-card p-6">
        {page.fields.map((field) => (
          <div key={field.name} className={field.input === 'checkbox' ? 'flex items-center gap-2' : 'space-y-2'}>
            <Label htmlFor={`field-${field.name}`}>
              {field.label}
              {field.required && <span aria-hidden="true"> *</span>}
            </Label>
            <FieldInput
              field={field}
              value={values[field.name] ?? (field.input === 'checkbox' ? false : '')}
              onChange={(v) => setValues((current) => ({ ...current, [field.name]: v }))}
            />
          </div>
        ))}
        {errors.length > 0 && (
          <ul className="list-disc space-y-1 pl-5 text-sm text-red-700">
            {errors.map((message) => (
              <li key={message}>{message}</li>
            ))}
          </ul>
        )}
        <Button type="submit" disabled={mutation.isPending}>
          Envoyer
        </Button>
      </form>
      <MutationResult mutation={mutation} successMessage="Envoyé avec succès." />
    </div>
  )
}
