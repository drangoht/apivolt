import { ErrorAlert } from '../components/ErrorAlert.js'

/** Page liste ou détail liée à une écriture : affichée sans appel (une visite ne doit rien modifier). */
export function WriteOperationRefused({ operation }: { operation: string }) {
  return (
    <ErrorAlert
      title="Page non affichée"
      lines={[
        `Une page liste ou détail ne peut afficher qu’une opération GET ; celle-ci est liée à « ${operation} ».`,
        'Corrigez la page dans la configuration (ou annulez la dernière retouche).',
      ]}
    />
  )
}
