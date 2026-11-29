import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import type { ApivoltConfig, Auth } from '../../shared/config-schema.js'
import { api } from '../api.js'
import { ErrorAlert } from '../components/ErrorAlert.js'
import { Button } from '../components/ui/button.js'
import { Input } from '../components/ui/input.js'
import { Label } from '../components/ui/label.js'
import { credentials } from '../credentials.js'
import { errorLines } from '../errors.js'

type Props = {
  projectId: string
  config: ApivoltConfig
  onClose: () => void
  /** Appelé quand l'hôte de l'API change : l'identifiant mémorisé a été oublié. */
  onHostChanged: () => void
}

type Variable = { key: string; value: string }

const SELECT_CLASS =
  'flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring'

/** Origine (schéma, hôte, port) de l'URL effective, variables de serveur substituées ; `null` si illisible. */
function effectiveOrigin(baseUrl: string, variables: Record<string, string> | undefined): string | null {
  const url = baseUrl.replace(/\{([^}]+)\}/g, (match, name: string) => variables?.[name] ?? match)
  try {
    return new URL(url).origin
  } catch {
    return null
  }
}

/** Réglages modifiables à la main : `api` et `auth` ne changent jamais autrement (ni par le LLM). */
export function ProjectSettings({ projectId, config, onClose, onHostChanged }: Props) {
  const queryClient = useQueryClient()
  const [baseUrl, setBaseUrl] = useState(config.api.baseUrl)
  const [variables, setVariables] = useState<Variable[]>(
    Object.entries(config.api.serverVariables ?? {}).map(([key, value]) => ({ key, value })),
  )
  const [authType, setAuthType] = useState<Auth['type']>(config.auth.type)
  const [authIn, setAuthIn] = useState<'header' | 'query'>(config.auth.type === 'apiKey' ? config.auth.in : 'header')
  const [authName, setAuthName] = useState(config.auth.type === 'apiKey' ? config.auth.name : '')

  const save = useMutation({
    mutationFn: (next: ApivoltConfig) => api.updateConfig(projectId, next, { manual: true }),
    onSuccess: async (_data, next) => {
      const before = effectiveOrigin(config.api.baseUrl, config.api.serverVariables)
      const after = effectiveOrigin(next.api.baseUrl, next.api.serverVariables)
      // Échec fermé : une URL illisible ou toute évolution de l'origine (schéma compris) fait oublier l'identifiant.
      if (before === null || after === null || before !== after) {
        // Un autre hôte ne doit jamais recevoir l'identifiant saisi pour l'ancien.
        credentials.forget(projectId)
        queryClient.removeQueries({ queryKey: ['relay', projectId] })
        onHostChanged()
      }
      await queryClient.invalidateQueries({ queryKey: ['project', projectId] })
    },
  })

  function buildAuth(): Auth {
    switch (authType) {
      case 'apiKey':
        return { type: 'apiKey', in: authIn, name: authName.trim() }
      case 'bearer':
        return { type: 'bearer' }
      case 'basic':
        return { type: 'basic' }
      case 'none':
        return { type: 'none' }
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    const serverVariables = Object.fromEntries(variables.filter((v) => v.key.trim() !== '').map((v) => [v.key.trim(), v.value]))
    save.mutate({
      ...config,
      api: { baseUrl: baseUrl.trim(), ...(Object.keys(serverVariables).length > 0 ? { serverVariables } : {}) },
      auth: buildAuth(),
    })
  }

  return (
    <form onSubmit={submit} className="max-w-xl space-y-6 rounded-lg border bg-card p-6">
      <h2 className="text-xl font-semibold">Réglages du projet</h2>

      <div className="space-y-2">
        <Label htmlFor="settings-base-url">URL de base</Label>
        <Input id="settings-base-url" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} />
        <p className="text-xs text-muted-foreground">
          Changer d’hôte fait oublier l’identifiant mémorisé : il ne doit pas être envoyé à un autre serveur.
        </p>
      </div>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">Variables de serveur</legend>
        {variables.map((variable, i) => (
          <div key={i} className="flex gap-2">
            <Input
              aria-label={`Nom de la variable ${i + 1}`}
              value={variable.key}
              onChange={(e) => setVariables((vs) => vs.map((v, j) => (j === i ? { ...v, key: e.target.value } : v)))}
            />
            <Input
              aria-label={`Valeur de la variable ${i + 1}`}
              value={variable.value}
              onChange={(e) => setVariables((vs) => vs.map((v, j) => (j === i ? { ...v, value: e.target.value } : v)))}
            />
            <Button type="button" variant="outline" size="sm" onClick={() => setVariables((vs) => vs.filter((_, j) => j !== i))}>
              Retirer
            </Button>
          </div>
        ))}
        <Button type="button" variant="outline" size="sm" onClick={() => setVariables((vs) => [...vs, { key: '', value: '' }])}>
          Ajouter une variable
        </Button>
      </fieldset>

      <div className="space-y-2">
        <Label htmlFor="settings-auth">Authentification</Label>
        <select id="settings-auth" className={SELECT_CLASS} value={authType} onChange={(e) => setAuthType(e.target.value as Auth['type'])}>
          <option value="none">Aucune</option>
          <option value="bearer">Jeton (Bearer)</option>
          <option value="basic">Basic</option>
          <option value="apiKey">Clé d’API</option>
        </select>
      </div>

      {authType === 'apiKey' && (
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="settings-auth-in">Emplacement</Label>
            <select id="settings-auth-in" className={SELECT_CLASS} value={authIn} onChange={(e) => setAuthIn(e.target.value as 'header' | 'query')}>
              <option value="header">En-tête</option>
              <option value="query">Paramètre d’URL</option>
            </select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="settings-auth-name">Nom du paramètre</Label>
            <Input id="settings-auth-name" value={authName} onChange={(e) => setAuthName(e.target.value)} />
          </div>
        </div>
      )}

      {save.isError && <ErrorAlert title="Réglages refusés" lines={errorLines(save.error)} />}
      {save.isSuccess && (
        <p role="status" className="text-sm text-green-700">
          Réglages enregistrés.
        </p>
      )}

      <div className="flex gap-2">
        <Button type="submit" disabled={save.isPending}>
          Enregistrer
        </Button>
        <Button type="button" variant="outline" onClick={onClose}>
          Fermer
        </Button>
      </div>
    </form>
  )
}
