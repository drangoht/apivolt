import { Link, Route, Routes } from 'react-router'
import { DemoBanner } from './demo/DemoBanner.js'
import { ProjectPage } from './pages/ProjectPage.js'
import { ProjectsPage } from './pages/ProjectsPage.js'

function NotFound() {
  return (
    <main className="mx-auto max-w-xl space-y-3 p-8">
      <h1 className="text-xl font-semibold">Page introuvable</h1>
      <Link to="/" className="text-sm text-primary hover:underline">
        Retour aux projets
      </Link>
    </main>
  )
}

export function App() {
  return (
    <>
      <DemoBanner />
      <Routes>
        <Route path="/" element={<ProjectsPage />} />
        <Route path="/p/:id/:pageId?" element={<ProjectPage />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
    </>
  )
}
