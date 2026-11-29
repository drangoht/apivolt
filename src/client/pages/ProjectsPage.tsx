import { Link } from 'react-router'
import { useMode, useProjects } from '../api.js'
import { ErrorAlert } from '../components/ErrorAlert.js'
import { ImportForm } from '../components/ImportForm.js'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card.js'
import { errorLines } from '../errors.js'

/** Écran d'accueil : projets du dossier de travail et import d'une spec. */
export function ProjectsPage() {
  const projects = useProjects()
  const mode = useMode()

  return (
    <main className="mx-auto max-w-5xl space-y-8 p-8">
      <header className="flex items-center gap-3">
        <img src="/logo.png" alt="" className="h-10 w-10" />
        <div>
          <h1 className="text-2xl font-semibold">Apivolt</h1>
          <p className="text-sm text-muted-foreground">Une interface pour votre API, tirée de sa spec OpenAPI.</p>
        </div>
      </header>

      <div className="grid gap-8 md:grid-cols-[1fr_20rem]">
        <section className="space-y-3">
          <h2 className="text-lg font-semibold">Projets</h2>
          {projects.isPending && <p className="text-sm text-muted-foreground">Chargement…</p>}
          {projects.isError && <ErrorAlert title="Liste des projets indisponible" lines={errorLines(projects.error)} />}
          {projects.data?.length === 0 && (
            <p className="rounded-lg border border-dashed p-6 text-sm text-muted-foreground">
              Aucun projet pour l’instant : importez une spec OpenAPI pour commencer.
            </p>
          )}
          <ul className="grid gap-3 sm:grid-cols-2">
            {projects.data?.map((project) => (
              <li key={project.id}>
                <Link to={`/p/${encodeURIComponent(project.id)}`} className="block h-full">
                  <Card className="h-full transition-colors hover:border-primary/50 hover:bg-accent/40">
                    <CardHeader className="p-4">
                      <CardTitle className="text-base">{project.name}</CardTitle>
                      <CardDescription className="font-mono text-xs">{project.id}</CardDescription>
                    </CardHeader>
                    {project.error && (
                      <CardContent className="p-4 pt-0 text-xs text-red-700">{project.error}</CardContent>
                    )}
                  </Card>
                </Link>
              </li>
            ))}
          </ul>
        </section>

        {mode.data?.mode === 'local' && (
          <aside>
            <ImportForm />
          </aside>
        )}
      </div>
    </main>
  )
}
