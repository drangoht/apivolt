import { useState, type FormEvent } from 'react'
import type { Auth } from '../../shared/config-schema.js'
import { Button } from './ui/button.js'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card.js'
import { Input } from './ui/input.js'
import { Label } from './ui/label.js'

type Props = {
  auth: Exclude<Auth, { type: 'none' }>
  /** `api.baseUrl` de la config affichée : l'origine à laquelle le relais enverra l'identifiant. */
  baseUrl: string
  onSubmit: (credential: string) => void
}

function originOf(baseUrl: string): string {
  try {
    return new URL(baseUrl).origin
  } catch {
    return baseUrl
  }
}

function describe(auth: Props['auth']): string {
  switch (auth.type) {
    case 'bearer':
      return 'Cette API attend un jeton (en-tête Authorization: Bearer).'
    case 'basic':
      return 'Cette API attend un nom d’utilisateur et un mot de passe (authentification Basic).'
    case 'apiKey':
      return `Cette API attend une clé, envoyée ${auth.in === 'header' ? 'dans l’en-tête' : 'dans le paramètre de requête'} « ${auth.name} ».`
  }
}

/** Saisie de l'identifiant de l'API cible ; il reste dans ce navigateur et n'est transmis qu'au relais. */
export function CredentialForm({ auth, baseUrl, onSubmit }: Props) {
  const [secret, setSecret] = useState('')
  const [user, setUser] = useState('')
  const [error, setError] = useState<string | null>(null)

  function submit(event: FormEvent) {
    event.preventDefault()
    if (auth.type === 'basic') {
      if (user === '' || user.includes(':')) {
        setError('Le nom d’utilisateur est obligatoire et ne peut pas contenir « : ».')
        return
      }
      onSubmit(`${user}:${secret}`)
      return
    }
    if (secret.trim() === '') {
      setError('Ce champ est obligatoire.')
      return
    }
    onSubmit(secret.trim())
  }

  const secretLabel = auth.type === 'bearer' ? 'Jeton' : auth.type === 'basic' ? 'Mot de passe' : 'Clé d’API'

  return (
    <Card className="mx-auto max-w-md">
      <CardHeader>
        <CardTitle>Identifiant requis</CardTitle>
        <CardDescription>{describe(auth)}</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="space-y-4" noValidate>
          <p className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 break-words">
            Cet identifiant sera envoyé à <strong>{originOf(baseUrl)}</strong>.
          </p>
          {auth.type === 'basic' && (
            <div className="space-y-2">
              <Label htmlFor="cred-user">Utilisateur</Label>
              <Input id="cred-user" autoComplete="off" value={user} onChange={(e) => setUser(e.target.value)} />
            </div>
          )}
          <div className="space-y-2">
            <Label htmlFor="cred-secret">{secretLabel}</Label>
            <Input
              id="cred-secret"
              type="password"
              autoComplete="off"
              value={secret}
              onChange={(e) => setSecret(e.target.value)}
            />
          </div>
          {error && (
            <p role="alert" className="text-sm text-red-700">
              {error}
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            Conservé uniquement dans ce navigateur (stockage local) et transmis au relais Apivolt pour chaque appel.
          </p>
          <Button type="submit">Enregistrer</Button>
        </form>
      </CardContent>
    </Card>
  )
}
