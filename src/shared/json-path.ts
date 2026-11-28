// Sous-ensemble restreint de JSONPath : `$`, `.clé`, `['clé']`, `[index]`, `[*]`.
// Interpréteur écrit à la main : ni filtre, ni `..`, ni expression, jamais d'eval.

export type JsonPath = string

type Token = { kind: 'key'; key: string } | { kind: 'index'; index: number } | { kind: 'wildcard' }

const KEY_CHAR = /[A-Za-z0-9_-]/
const MAX_INDEX_DIGITS = 9

/** Découpe un chemin en jetons ; `null` si le chemin sort de la grammaire. */
function tokenize(path: string): Token[] | null {
  if (path[0] !== '$') return null
  const tokens: Token[] = []
  let i = 1
  while (i < path.length) {
    const c = path[i]
    if (c === '.') {
      let j = i + 1
      while (j < path.length && KEY_CHAR.test(path[j]!)) j++
      if (j === i + 1) return null
      tokens.push({ kind: 'key', key: path.slice(i + 1, j) })
      i = j
    } else if (c === '[') {
      const next = path[i + 1]
      if (next === '*') {
        if (path[i + 2] !== ']') return null
        tokens.push({ kind: 'wildcard' })
        i += 3
      } else if (next === "'" || next === '"') {
        const end = path.indexOf(next, i + 2)
        if (end < 0 || path[end + 1] !== ']') return null
        const key = path.slice(i + 2, end)
        if (key.includes('\\')) return null
        tokens.push({ kind: 'key', key })
        i = end + 2
      } else {
        let j = i + 1
        while (j < path.length && path[j]! >= '0' && path[j]! <= '9') j++
        if (j === i + 1 || j - i - 1 > MAX_INDEX_DIGITS || path[j] !== ']') return null
        tokens.push({ kind: 'index', index: Number(path.slice(i + 1, j)) })
        i = j + 1
      }
    } else {
      return null
    }
  }
  return tokens
}

export function isValidPath(path: string): boolean {
  return typeof path === 'string' && tokenize(path) !== null
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function step(value: unknown, token: Token): unknown[] {
  switch (token.kind) {
    case 'key':
      if (token.key === '__proto__' || !isPlainObject(value) || !Object.hasOwn(value, token.key)) return []
      return [value[token.key]]
    case 'index':
      if (!Array.isArray(value) || !Object.hasOwn(value, token.index)) return []
      return [value[token.index]]
    case 'wildcard':
      if (Array.isArray(value)) return [...value]
      if (isPlainObject(value)) return Object.keys(value).filter((k) => k !== '__proto__').map((k) => value[k])
      return []
  }
}

/** Toutes les valeurs désignées par le chemin ; `[]` si le chemin est invalide ou ne désigne rien. */
export function evaluateAll(data: unknown, path: JsonPath): unknown[] {
  const tokens = typeof path === 'string' ? tokenize(path) : null
  if (!tokens) return []
  let current: unknown[] = [data]
  for (const token of tokens) {
    current = current.flatMap((v) => step(v, token))
    if (current.length === 0) return []
  }
  return current.filter((v) => v !== undefined)
}

/** Première valeur désignée par le chemin ; `undefined` si absente ou si le chemin est invalide. */
export function evaluatePath(data: unknown, path: JsonPath): unknown {
  return evaluateAll(data, path)[0]
}
