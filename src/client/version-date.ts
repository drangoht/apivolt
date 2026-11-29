const VERSION_NAME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2})-(\d{2})-(\d{2})(?:\.(\d{1,3}))?Z/

/**
 * Date lisible (heure locale, français) d'un nom de version d'historique (`2026-11-28T10-20-30.123Z.json`).
 * Nom illisible : renvoyé tel quel.
 */
export function formatVersionName(name: string): string {
  const m = VERSION_NAME.exec(name)
  if (!m) return name
  const [, y, mo, d, h, mi, s, ms] = m
  const date = new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s), Number(ms ?? 0)))
  if (Number.isNaN(date.getTime())) return name
  return new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeStyle: 'medium' }).format(date)
}
