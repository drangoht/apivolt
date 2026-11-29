import type { Format } from '../../shared/config-schema.js'
import { cn } from '../lib/utils.js'

// Toute valeur vient d'une API tierce : rendue comme texte par React, jamais comme HTML. Les URL ne deviennent un lien
// ou une image que si elles sont en http(s) ; les couleurs de badge passent par une palette fermée.

type Props = {
  /** Libellé du champ : texte alternatif des images. */
  label?: string
  value: unknown
  format: Format
  badgeColors?: Record<string, string>
}

const BADGE_PALETTE: Record<string, string> = {
  green: 'bg-green-100 text-green-800 border-green-200',
  red: 'bg-red-100 text-red-800 border-red-200',
  yellow: 'bg-yellow-100 text-yellow-800 border-yellow-200',
  orange: 'bg-orange-100 text-orange-800 border-orange-200',
  blue: 'bg-blue-100 text-blue-800 border-blue-200',
  purple: 'bg-purple-100 text-purple-800 border-purple-200',
  gray: 'bg-gray-100 text-gray-800 border-gray-200',
}

const numberFormat = new Intl.NumberFormat('fr-FR')
const dateFormat = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium' })
const dateTimeFormat = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short' })

/** URL http(s) normalisée, sinon `null` (javascript:, data:, chemin relatif…). */
export function safeHttpUrl(value: unknown): string | null {
  if (typeof value !== 'string' || !/^https?:\/\//i.test(value)) return null
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null
  } catch {
    return null
  }
}

/** Représentation texte d'une valeur quelconque (objet → JSON compact). */
export function toText(value: unknown): string {
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') return String(value)
  try {
    return JSON.stringify(value) ?? String(value)
  } catch {
    return String(value)
  }
}

function formatDate(value: unknown): string | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null
  if (typeof value === 'string' && !/^\d{4}-\d{2}-\d{2}/.test(value)) return null
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return null
  const hasTime = typeof value === 'number' || /T\d{2}:\d{2}/.test(value)
  return (hasTime ? dateTimeFormat : dateFormat).format(date)
}

function formatNumber(value: unknown): string | null {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN
  return Number.isFinite(n) ? numberFormat.format(n) : null
}

function Text({ children }: { children: string }) {
  return <span className="break-words">{children}</span>
}

export function FieldValue({ value, format, badgeColors, label }: Props) {
  if (value === undefined || value === null) return <span className="text-muted-foreground">—</span>

  switch (format) {
    case 'number':
      return <Text>{formatNumber(value) ?? toText(value)}</Text>
    case 'date':
      return <Text>{formatDate(value) ?? toText(value)}</Text>
    case 'boolean':
      return <Text>{value === true ? 'Oui' : value === false ? 'Non' : toText(value)}</Text>
    case 'badge': {
      const label = toText(value)
      const colorName = badgeColors && Object.hasOwn(badgeColors, label) ? badgeColors[label] : undefined
      const classes = (colorName && Object.hasOwn(BADGE_PALETTE, colorName) ? BADGE_PALETTE[colorName] : undefined) ?? BADGE_PALETTE.gray
      return (
        <span className={cn('inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-semibold', classes)}>
          {label}
        </span>
      )
    }
    case 'image': {
      const src = safeHttpUrl(value)
      if (!src) return <Text>{toText(value)}</Text>
      return (
        <img
          src={src}
          alt={label ?? 'Image'}
          loading="lazy"
          referrerPolicy="no-referrer"
          className="max-h-32 max-w-full rounded border bg-muted object-contain"
        />
      )
    }
    case 'link': {
      const href = safeHttpUrl(value)
      if (!href) return <Text>{toText(value)}</Text>
      return (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          referrerPolicy="no-referrer"
          className="break-all text-primary underline-offset-4 hover:underline"
        >
          {typeof value === 'string' ? value : href}
        </a>
      )
    }
    case 'json':
    case 'code': {
      const text = format === 'code' && typeof value === 'string' ? value : JSON.stringify(value, null, 2) ?? toText(value)
      return (
        <pre className="max-h-96 overflow-auto rounded-md bg-muted p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words">
          {text}
        </pre>
      )
    }
    case 'text':
      return <Text>{toText(value)}</Text>
  }
}
