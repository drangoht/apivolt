import { useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router'
import { Button } from '../components/ui/button.js'
import { Input } from '../components/ui/input.js'
import { Label } from '../components/ui/label.js'

/** Demande les paramètres de chemin absents de l'URL (page ouverte directement depuis la navigation). */
export function MissingParamsForm({ names }: { names: string[] }) {
  const [searchParams, setSearchParams] = useSearchParams()
  const [values, setValues] = useState<Record<string, string>>({})

  function submit(event: FormEvent) {
    event.preventDefault()
    const next = new URLSearchParams(searchParams)
    for (const name of names) {
      const value = values[name]?.trim()
      if (value) next.set(name, value)
    }
    setSearchParams(next)
  }

  return (
    <form onSubmit={submit} className="max-w-md space-y-4 rounded-lg border bg-card p-6">
      <p className="text-sm text-muted-foreground">Cette page a besoin de paramètres pour appeler l’API.</p>
      {names.map((name) => (
        <div key={name} className="space-y-2">
          <Label htmlFor={`param-${name}`}>{name}</Label>
          <Input
            id={`param-${name}`}
            required
            value={values[name] ?? ''}
            onChange={(e) => setValues((v) => ({ ...v, [name]: e.target.value }))}
          />
        </div>
      ))}
      <Button type="submit">Afficher</Button>
    </form>
  )
}
