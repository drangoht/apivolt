import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useRef, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router'
import { ApiError, api, useLlmStatus } from '../api.js'
import { errorLines, providerErrorLines } from '../errors.js'
import { ErrorAlert } from './ErrorAlert.js'
import { LlmSetupHelp } from './LlmSetupHelp.js'
import { Button } from './ui/button.js'
import { Input } from './ui/input.js'
import { Label } from './ui/label.js'

function DocsError({ error }: { error: unknown }) {
  if (error instanceof ApiError) {
    if (error.status === 503) return <LlmSetupHelp feature="docs" />
    if (error.status === 504) {
      return (
        <ErrorAlert
          title="La génération a pris trop de temps"
          lines={[
            error.message,
            'Essayez une adresse plus précise (la page de référence de l’API). Avec un modèle local lent, allongez le délai (timeoutSeconds dans ~/.apivolt/settings.json).',
          ]}
        />
      )
    }
    if (error.status === 502) {
      return <ErrorAlert title="Le fournisseur du modèle a renvoyé une erreur" lines={providerErrorLines(error.message)} />
    }
    return <ErrorAlert title="Import refusé" lines={[error.message, ...(error.details ?? [])]} />
  }
  return <ErrorAlert title="Import refusé" lines={errorLines(error)} />
}

/** Création d'un projet depuis l'URL d'une documentation : le serveur l'explore puis le modèle rédige la spec. */
export function DocsImportForm() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const status = useLlmStatus()
  const [url, setUrl] = useState('')
  const [name, setName] = useState('')
  const [localError, setLocalError] = useState<string | null>(null)
  const [created, setCreated] = useState<{ id: string; warning: string } | null>(null)
  const controller = useRef<AbortController | null>(null)

  const create = useMutation({
    mutationFn: (input: { url: string; name: string }) => {
      const c = new AbortController()
      controller.current = c
      return api.createFromDocs(input, c.signal)
    },
    onSuccess: async ({ id, warning }) => {
      await queryClient.invalidateQueries({ queryKey: ['projects'] })
      // API sur une autre origine que la documentation : l'utilisateur lit l'avertissement avant d'ouvrir le projet.
      if (warning) setCreated({ id, warning })
      else void navigate(`/p/${encodeURIComponent(id)}`)
    },
  })

  if (created) {
    return (
      <div className="space-y-4">
        <div role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <p className="font-semibold">Projet créé : vérifiez l’adresse de l’API</p>
          <p className="mt-1 break-words">{created.warning}</p>
        </div>
        <Button type="button" className="w-full" onClick={() => void navigate(`/p/${encodeURIComponent(created.id)}`)}>
          Ouvrir le projet
        </Button>
      </div>
    )
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    setLocalError(null)
    let parsed: URL
    try {
      parsed = new URL(url.trim())
    } catch {
      return setLocalError('Saisissez une adresse http ou https complète (https://…).')
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return setLocalError('Saisissez une adresse http ou https complète (https://…).')
    }
    create.mutate({ url: parsed.href, name: name.trim() || parsed.hostname })
  }

  function cancel() {
    controller.current?.abort()
    create.reset()
  }

  if (status.isPending) return <p className="text-sm text-muted-foreground">Vérification du modèle…</p>
  if (!status.data?.available) return <LlmSetupHelp feature="docs" />

  return (
    <form onSubmit={submit} className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Apivolt parcourt jusqu’à 20 pages de ce site (même dossier que l’adresse) puis le modèle en tire une spec
        OpenAPI. Comptez jusqu’à quelques minutes.
      </p>
      <div className="space-y-2">
        <Label htmlFor="docs-url">URL de la documentation</Label>
        <Input
          id="docs-url"
          type="text"
          inputMode="url"
          placeholder="https://docs.exemple.com/api/"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          maxLength={2000}
          disabled={create.isPending}
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="docs-name">Nom du projet</Label>
        <Input
          id="docs-name"
          placeholder="Nom de l’hôte par défaut"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={200}
          disabled={create.isPending}
        />
      </div>
      {localError && <ErrorAlert title={localError} />}
      {create.isError && <DocsError error={create.error} />}
      {create.isPending ? (
        <div className="flex gap-2">
          <Button type="submit" disabled className="flex-1">
            Exploration et génération…
          </Button>
          <Button type="button" variant="outline" onClick={cancel}>
            Annuler
          </Button>
        </div>
      ) : (
        <Button type="submit" className="w-full">
          Générer la spec
        </Button>
      )}
    </form>
  )
}
