import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router'
import { api } from '../api.js'
import { errorLines } from '../errors.js'
import { cn } from '../lib/utils.js'
import { DocsImportForm } from './DocsImportForm.js'
import { ErrorAlert } from './ErrorAlert.js'
import { Button } from './ui/button.js'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card.js'
import { Input } from './ui/input.js'
import { Label } from './ui/label.js'

const MAX_SPEC_BYTES = 5 * 1024 * 1024

type Source = 'file' | 'url' | 'docs'
const TABS: { id: Source; label: string }[] = [
  { id: 'file', label: 'Depuis un fichier' },
  { id: 'url', label: 'Depuis une URL' },
  { id: 'docs', label: 'Depuis une documentation' },
]

const DESCRIPTIONS: Record<Source, string> = {
  file: 'OpenAPI 3 ou Swagger 2, en JSON ou en YAML.',
  url: 'L’adresse d’une spec OpenAPI 3 ou Swagger 2 (JSON ou YAML), téléchargée par le serveur Apivolt.',
  docs: 'Une spec rédigée depuis les pages d’une documentation.',
}

/** Nouveau projet : fichier de spec, URL d'une spec, ou spec tirée d'une documentation en ligne par le modèle. */
export function ImportForm() {
  const [source, setSource] = useState<Source>('file')

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Importer une spec</CardTitle>
        <CardDescription>{DESCRIPTIONS[source]}</CardDescription>
        <div role="tablist" aria-label="Source de la spec" className="flex gap-1 rounded-md bg-muted p-1">
          {TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              id={`import-tab-${tab.id}`}
              aria-selected={source === tab.id}
              aria-controls="import-panel"
              onClick={() => setSource(tab.id)}
              className={cn(
                'flex-1 rounded px-2 py-1 text-xs font-medium transition-colors',
                source === tab.id ? 'bg-background shadow-sm' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </CardHeader>
      <CardContent id="import-panel" role="tabpanel" aria-labelledby={`import-tab-${source}`}>
        {source === 'file' ? <FileImportForm /> : source === 'url' ? <UrlImportForm /> : <DocsImportForm />}
      </CardContent>
    </Card>
  )
}

/** Import d'une spec par son URL : le serveur la télécharge ; nom par défaut = titre de la spec. */
function UrlImportForm() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [url, setUrl] = useState('')
  const [name, setName] = useState('')
  const [localError, setLocalError] = useState<string | null>(null)

  const create = useMutation({
    mutationFn: api.createFromUrl,
    onSuccess: async ({ id }) => {
      await queryClient.invalidateQueries({ queryKey: ['projects'] })
      void navigate(`/p/${encodeURIComponent(id)}`)
    },
  })

  function submit(event: FormEvent) {
    event.preventDefault()
    setLocalError(null)
    const target = url.trim()
    if (!/^https?:\/\/\S+$/i.test(target)) return setLocalError('Saisissez une adresse http ou https.')
    const projectName = name.trim()
    create.mutate(projectName ? { url: target, name: projectName } : { url: target })
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor="import-url">URL de la spec</Label>
        <Input
          id="import-url"
          type="url"
          inputMode="url"
          placeholder="https://petstore3.swagger.io/api/v3/openapi.json"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          maxLength={2000}
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="import-url-name">Nom du projet</Label>
        <Input
          id="import-url-name"
          placeholder="Titre de la spec"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={200}
        />
      </div>
      {localError && <ErrorAlert title={localError} />}
      {create.isError && <ErrorAlert title="Import refusé" lines={errorLines(create.error)} />}
      <Button type="submit" disabled={create.isPending} className="w-full">
        {create.isPending ? 'Téléchargement…' : 'Importer'}
      </Button>
    </form>
  )
}

/** Import d'une spec OpenAPI (JSON ou YAML) : crée un projet avec son interface par défaut. */
function FileImportForm() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [name, setName] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [localError, setLocalError] = useState<string | null>(null)

  const create = useMutation({
    mutationFn: api.createProject,
    onSuccess: async ({ id }) => {
      await queryClient.invalidateQueries({ queryKey: ['projects'] })
      void navigate(`/p/${encodeURIComponent(id)}`)
    },
  })

  async function submit(event: FormEvent) {
    event.preventDefault()
    setLocalError(null)
    if (!file) return setLocalError('Choisissez un fichier de spec.')
    if (file.size > MAX_SPEC_BYTES) return setLocalError('Fichier trop volumineux (5 Mo maximum).')
    const projectName = name.trim() || file.name.replace(/\.(json|ya?ml)$/i, '')
    create.mutate({ name: projectName, spec: await file.text() })
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor="import-file">Fichier</Label>
        <Input
          id="import-file"
          type="file"
          accept=".json,.yaml,.yml,application/json,application/yaml"
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="import-name">Nom du projet</Label>
        <Input
          id="import-name"
          placeholder={file ? file.name.replace(/\.(json|ya?ml)$/i, '') : 'Mon API'}
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={200}
        />
      </div>
      {localError && <ErrorAlert title={localError} />}
      {create.isError && <ErrorAlert title="Import refusé" lines={errorLines(create.error)} />}
      <Button type="submit" disabled={create.isPending} className="w-full">
        {create.isPending ? 'Import en cours…' : 'Importer'}
      </Button>
    </form>
  )
}
