import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router'
import { api } from '../api.js'
import { errorLines } from '../errors.js'
import { ErrorAlert } from './ErrorAlert.js'
import { Button } from './ui/button.js'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card.js'
import { Input } from './ui/input.js'
import { Label } from './ui/label.js'

const MAX_SPEC_BYTES = 5 * 1024 * 1024

/** Import d'une spec OpenAPI (JSON ou YAML) : crée un projet avec son interface par défaut. */
export function ImportForm() {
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
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Importer une spec</CardTitle>
        <CardDescription>OpenAPI 3 ou Swagger 2, en JSON ou en YAML.</CardDescription>
      </CardHeader>
      <CardContent>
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
      </CardContent>
    </Card>
  )
}
