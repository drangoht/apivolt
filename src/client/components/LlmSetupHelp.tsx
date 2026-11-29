const FEATURES = {
  retouch: {
    needs: 'La retouche par instruction a besoin',
    footer: 'La retouche n’est pas disponible en mode démo. La configuration actuelle reste inchangée.',
  },
  docs: {
    needs: 'La spec depuis une documentation a besoin',
    footer: 'Cette fonction n’est pas disponible en mode démo. Vous pouvez toujours importer un fichier de spec.',
  },
} as const

/** Explique comment configurer le modèle de langage (affiché quand il est indisponible). */
export function LlmSetupHelp({ feature = 'retouch' }: { feature?: keyof typeof FEATURES }) {
  const text = FEATURES[feature]
  return (
    <div className="space-y-3 rounded-lg border bg-muted/40 p-4 text-sm">
      <p className="font-semibold">Aucun modèle de langage n’est configuré.</p>
      <p>
        {text.needs} d’un modèle compatible avec l’API OpenAI. Renseignez-le dans le fichier{' '}
        <code className="rounded bg-muted px-1 font-mono">~/.apivolt/settings.json</code> ou avec les variables
        d’environnement suivantes, puis relancez Apivolt :
      </p>
      <ul className="list-disc space-y-1 pl-5">
        <li>
          <code className="rounded bg-muted px-1 font-mono">APIVOLT_LLM_MODEL</code> : nom du modèle ;
        </li>
        <li>
          <code className="rounded bg-muted px-1 font-mono">APIVOLT_LLM_API_KEY</code> : clé d’API du fournisseur ;
        </li>
        <li>
          <code className="rounded bg-muted px-1 font-mono">APIVOLT_LLM_BASE_URL</code> : adresse du fournisseur
          (facultative, pour un service autre que celui par défaut).
        </li>
      </ul>
      <p className="text-muted-foreground">
        {text.footer}
      </p>
    </div>
  )
}
