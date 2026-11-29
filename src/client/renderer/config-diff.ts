import type { ApivoltConfig, Field, Format, Page } from '../../shared/config-schema.js'

/** Changements regroupés par portée : une page, la navigation ou le général. */
export type ConfigChange = { scope: string; lines: string[] }

const FORMAT_LABELS: Record<Format, string> = {
  text: 'texte',
  number: 'nombre',
  date: 'date',
  boolean: 'booléen',
  badge: 'badge',
  image: 'image',
  link: 'lien',
  json: 'JSON',
  code: 'code',
}

/** Sérialisation indépendante de l'ordre des clés. */
function stable(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) => {
    if (typeof v === 'object' && v !== null && !Array.isArray(v)) {
      return Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
    }
    return v
  })
}

const same = (a: unknown, b: unknown) => stable(a) === stable(b)
const q = (text: string) => `« ${text} »`

type Keyed<T> = { key: string; name: string; item: T }

/** Compare deux listes d'éléments identifiés par une clé : ajouts, retraits, modifications, réordonnancement. */
function diffKeyed<T>(
  noun: { added: string; removed: string; reordered: string },
  before: Keyed<T>[],
  after: Keyed<T>[],
  describe: (before: T, after: T) => string[],
): string[] {
  const lines: string[] = []
  const beforeByKey = new Map(before.map((e) => [e.key, e]))
  const afterByKey = new Map(after.map((e) => [e.key, e]))
  for (const e of after) if (!beforeByKey.has(e.key)) lines.push(`${noun.added} : ${q(e.name)}`)
  for (const e of before) if (!afterByKey.has(e.key)) lines.push(`${noun.removed} : ${q(e.name)}`)
  for (const e of after) {
    const old = beforeByKey.get(e.key)
    if (old) lines.push(...describe(old.item, e.item))
  }
  const commonBefore = before.filter((e) => afterByKey.has(e.key)).map((e) => e.key)
  const commonAfter = after.filter((e) => beforeByKey.has(e.key)).map((e) => e.key)
  if (commonBefore.join('\u0000') !== commonAfter.join('\u0000')) lines.push(noun.reordered)
  return lines
}

function fieldKeyed(fields: Field[], prefix = ''): Keyed<Field>[] {
  return fields.map((f) => ({ key: prefix + f.field, name: f.label || f.field, item: f }))
}

function describeField(before: Field, after: Field): string[] {
  const lines: string[] = []
  if (before.label !== after.label) lines.push(`Libellé : ${q(before.label)} devient ${q(after.label)}`)
  if (before.format !== after.format) {
    lines.push(`Le format de ${q(after.label || after.field)} : ${FORMAT_LABELS[before.format]} → ${FORMAT_LABELS[after.format]}`)
  }
  if (!same(before.badgeColors, after.badgeColors)) lines.push(`Couleurs de badge modifiées pour ${q(after.label || after.field)}`)
  return lines
}

const FIELD_NOUNS = { added: 'Colonne ajoutée', removed: 'Colonne retirée', reordered: 'Colonnes réordonnées' }

function describeSort(sort: { field: string; direction: 'asc' | 'desc' } | undefined): string {
  if (!sort) return 'aucun'
  return `${sort.field} ${sort.direction === 'asc' ? 'croissant' : 'décroissant'}`
}

/** Clés d'une page déjà couvertes par des lignes spécifiques ; le reste donne « autres changements ». */
function handledKeys(page: Page): string[] {
  switch (page.type) {
    case 'list':
      return ['columns', 'sort', 'operation', 'id', 'type']
    case 'detail':
      return ['sections', 'operation', 'id', 'type']
    case 'form':
      return ['fields', 'operation', 'id', 'type']
    case 'action':
      return ['label', 'confirm', 'operation', 'id', 'type']
  }
}

function withoutKeys(page: Page, keys: string[]): unknown {
  return Object.fromEntries(Object.entries(page).filter(([k]) => !keys.includes(k)))
}

function pageLines(before: Page, after: Page): string[] {
  const lines: string[] = []
  if (before.type !== after.type) return [`Type de page : ${before.type} → ${after.type}`]
  if (before.operation !== after.operation) lines.push(`Opération : ${before.operation} → ${after.operation}`)

  if (before.type === 'list' && after.type === 'list') {
    lines.push(...diffKeyed(FIELD_NOUNS, fieldKeyed(before.columns), fieldKeyed(after.columns), describeField))
    if (!same(before.sort, after.sort)) lines.push(`Tri : ${describeSort(before.sort)} → ${describeSort(after.sort)}`)
  } else if (before.type === 'detail' && after.type === 'detail') {
    const flat = (p: typeof before) => p.sections.flatMap((s) => fieldKeyed(s.fields, `${s.label}\u0000`))
    lines.push(
      ...diffKeyed(
        { added: 'Champ ajouté', removed: 'Champ retiré', reordered: 'Champs réordonnés' },
        flat(before),
        flat(after),
        describeField,
      ),
    )
    const labels = (p: typeof before) => p.sections.map((s) => s.label).join('\u0000')
    if (labels(before) !== labels(after) && lines.length === 0) lines.push('Sections modifiées')
  } else if (before.type === 'form' && after.type === 'form') {
    const keyed = (p: typeof before) => p.fields.map((f) => ({ key: f.name, name: f.label || f.name, item: f }))
    lines.push(
      ...diffKeyed(
        { added: 'Champ de formulaire ajouté', removed: 'Champ de formulaire retiré', reordered: 'Champs réordonnés' },
        keyed(before),
        keyed(after),
        (b, a) => (same(b, a) ? [] : [`Champ de formulaire ${q(a.label || a.name)} modifié`]),
      ),
    )
  } else if (before.type === 'action' && after.type === 'action') {
    if (before.label !== after.label) lines.push(`Libellé : ${q(before.label)} devient ${q(after.label)}`)
    if (before.confirm !== after.confirm) lines.push(`Confirmation : ${before.confirm ? 'oui' : 'non'} → ${after.confirm ? 'oui' : 'non'}`)
  }

  const keys = handledKeys(after)
  if (!same(withoutKeys(before, keys), withoutKeys(after, keys))) lines.push('Autres changements (paramètres de la page)')
  return lines
}

function navigationLines(before: ApivoltConfig['navigation'], after: ApivoltConfig['navigation']): string[] {
  const keyed = (nav: typeof before) => nav.map((n) => ({ key: n.page, name: n.label, item: n }))
  return diffKeyed(
    { added: 'Entrée ajoutée', removed: 'Entrée retirée', reordered: 'Entrées réordonnées' },
    keyed(before),
    keyed(after),
    (b, a) => {
      const out: string[] = []
      if (b.label !== a.label) out.push(`Libellé : ${q(b.label)} devient ${q(a.label)}`)
      if (b.icon !== a.icon) out.push(`Icône de ${q(a.label)} modifiée`)
      return out
    },
  )
}

/** Liste lisible des changements entre deux configurations (fonction pure, sans effet de bord). */
export function diffConfigs(before: ApivoltConfig, after: ApivoltConfig): ConfigChange[] {
  const changes: ConfigChange[] = []
  const general: string[] = []
  if (before.name !== after.name) general.push(`Nom : ${q(before.name)} devient ${q(after.name)}`)

  const beforePages = new Map(before.pages.map((p) => [p.id, p]))
  const afterPages = new Map(after.pages.map((p) => [p.id, p]))
  for (const page of after.pages) {
    const old = beforePages.get(page.id)
    if (!old) changes.push({ scope: `Page ${q(page.id)}`, lines: [`Page ajoutée (${page.type}, ${page.operation})`] })
    else {
      const lines = pageLines(old, page)
      if (lines.length > 0) changes.push({ scope: `Page ${q(page.id)}`, lines })
    }
  }
  for (const page of before.pages) {
    if (!afterPages.has(page.id)) changes.push({ scope: `Page ${q(page.id)}`, lines: ['Page retirée'] })
  }
  const commonBefore = before.pages.filter((p) => afterPages.has(p.id)).map((p) => p.id)
  const commonAfter = after.pages.filter((p) => beforePages.has(p.id)).map((p) => p.id)
  if (commonBefore.join('\u0000') !== commonAfter.join('\u0000')) general.push('Pages réordonnées')

  const nav = navigationLines(before.navigation, after.navigation)
  if (nav.length > 0) changes.push({ scope: 'Navigation', lines: nav })

  if (!same(before.api, after.api) || !same(before.auth, after.auth)) {
    general.push('autres changements (hôte de l’API ou authentification)')
  }
  if (general.length > 0) changes.unshift({ scope: 'Général', lines: general })

  // Filet de sécurité : une différence que rien de ce qui précède n'a su décrire.
  if (changes.length === 0 && !same(before, after)) {
    changes.push({ scope: 'Général', lines: ['autres changements'] })
  }
  return changes
}

/** Identifiants des pages ajoutées ou modifiées (pour l'aperçu), dans l'ordre de la config proposée. */
export function changedPageIds(before: ApivoltConfig, after: ApivoltConfig): string[] {
  const beforePages = new Map(before.pages.map((p) => [p.id, p]))
  return after.pages.filter((p) => !same(beforePages.get(p.id), p)).map((p) => p.id)
}
