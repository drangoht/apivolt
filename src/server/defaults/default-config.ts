// Interface par défaut déduite d'une spec OpenAPI, sans LLM (conception §5.3). Déterministe : même spec, même config.

import {
  CONFIG_VERSION,
  type ApivoltConfig,
  type Auth,
  type DetailPage,
  type Field,
  type FormPage,
  type ListPage,
  type Page,
} from '../../shared/config-schema.js'
import { listOperations, type OpenApiDoc, type OperationEntry } from '../../shared/operations.js'
import { detectPagination, detectTotal } from './pagination.js'
import {
  childPath,
  contentSchema,
  declaresJsonResponse,
  formatFor,
  humanize,
  isRecord,
  isScalar,
  isStructured,
  properties,
  resolveSchema,
  scalarFields,
  schemaType,
  successSchema,
  type Schema,
} from './schema.js'

export const FALLBACK_BASE_URL = 'https://example.invalid'

const MAX_COLUMNS = 6
const MAX_MAIN_FIELDS = 20
const MAX_SECTION_FIELDS = 8
const ITEMS_NAMES = ['data', 'results', 'items', 'records', 'entries', 'list', 'content', 'values']
const ENVELOPE_NAMES = ['data', 'result', 'item']
const TEXTAREA_NAME = /description|comment|notes?$|body|content|message|bio|text/i

type Op = OperationEntry & {
  /** Segments du chemin après le préfixe commun à toute la spec (`/api/v2`…), paramètres compris. */
  segments: string[]
  hasPathParam: boolean
  group: string
  response: Schema | undefined
}

// --- serveur et authentification ---------------------------------------------------------------

/**
 * Serveur de l'API. Une adresse relative (`/api/v3`) ou l'absence de `servers` se résout, comme le prévoit OpenAPI,
 * par rapport à l'URL d'où la spec a été téléchargée ; sans elle (import d'un fichier), repli sur `FALLBACK_BASE_URL`.
 */
function resolveApi(spec: OpenApiDoc, specUrl?: URL): ApivoltConfig['api'] {
  const server = spec.servers?.[0]
  if (!server) return { baseUrl: specUrl ? specUrl.origin : FALLBACK_BASE_URL }
  const variables: Record<string, string> = {}
  for (const [name, variable] of Object.entries(server.variables ?? {})) variables[name] = String(variable.default)
  let url = server.url.replace(/\{([^}]*)\}/g, (_, name: string) => variables[name] ?? '')
  if (!/^https?:\/\//i.test(url)) {
    let resolved: string | undefined
    if (specUrl) {
      try {
        resolved = new URL(url || '/', specUrl).href
      } catch {
        resolved = undefined
      }
    }
    url = resolved ?? FALLBACK_BASE_URL + (url.startsWith('/') ? url : `/${url}`)
  }
  let baseUrl = FALLBACK_BASE_URL
  try {
    const parsed = new URL(url)
    baseUrl = `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '')
  } catch {
    // URL inutilisable : repli.
  }
  return Object.keys(variables).length > 0 ? { baseUrl, serverVariables: variables } : { baseUrl }
}

/** Premier schéma de sécurité pris en charge (clé d'API en en-tête ou requête, bearer, basic), sinon `none`. */
function resolveAuth(spec: OpenApiDoc): Auth {
  for (const scheme of Object.values(spec.components?.securitySchemes ?? {})) {
    if (!isRecord(scheme) || '$ref' in scheme) continue
    if (scheme.type === 'apiKey' && (scheme.in === 'header' || scheme.in === 'query') && scheme.name) {
      return { type: 'apiKey', in: scheme.in, name: scheme.name }
    }
    if (scheme.type === 'http') {
      const kind = scheme.scheme.toLowerCase()
      if (kind === 'bearer') return { type: 'bearer' }
      if (kind === 'basic') return { type: 'basic' }
    }
  }
  return { type: 'none' }
}

// --- opérations ----------------------------------------------------------------------------------

const isParam = (segment: string) => /^\{[^}]*\}$/.test(segment)
const splitPath = (path: string) => path.split('/').filter(Boolean)

/** Préfixe commun à tous les chemins, dernier segment exclu (`/api/v2` pour PokeAPI). */
function commonPrefixLength(paths: string[]): number {
  const lists = paths.map((p) => splitPath(p).slice(0, -1))
  const first = lists[0] ?? []
  let n = 0
  while (n < first.length && !isParam(first[n]!) && lists.every((l) => l[n] === first[n])) n++
  return n
}

function prepareOperations(spec: OpenApiDoc): Op[] {
  const entries = listOperations(spec)
  const prefix = commonPrefixLength(entries.map((e) => e.path))
  return entries.map((entry) => {
    const all = splitPath(entry.path)
    const segments = all.length > prefix ? all.slice(prefix) : all
    const pathLevel = spec.paths[entry.path]?.parameters ?? []
    const op = { ...entry.op, parameters: [...pathLevel, ...(entry.op.parameters ?? [])] }
    const tag = entry.op.tags?.[0]
    return {
      ...entry,
      op,
      segments,
      hasPathParam: all.some(isParam),
      group: tag ?? segments.find((s) => !isParam(s)) ?? '',
      response: entry.method === 'GET' ? successSchema(entry.op.responses) : undefined,
    }
  })
}

function slug(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

function pathLabel(op: Op): string {
  // Pas de `humanize` : les segments littéraux (`/images/BkIEhN3pG`) gardent leur casse.
  const text = (s: string) => s.replace(/[_\-\s]+/g, ' ').trim()
  const label = text(op.segments.filter((s) => !isParam(s)).join(' ')) || text(op.group) || op.path
  return label.charAt(0).toUpperCase() + label.slice(1)
}

function usableSummary(op: Op): string | undefined {
  const summary = op.op.summary?.trim()
  return summary && !summary.startsWith('/') && summary.length <= 60 ? summary : undefined
}

function contextOf(op: Op): string[] {
  return op.segments.filter((s) => !isParam(s))
}

// --- pages ---------------------------------------------------------------------------------------

type Collection = { items: string; item: Schema | undefined }
/** Élément supposé `{ name, url }` d'une liste sans schéma (voir `untypedListPage`). */
const NAMED_RESOURCE = 'named-resource'
type ListItem = Schema | undefined | typeof NAMED_RESOURCE

/**
 * Tableau à la racine (`$`), sinon propriété tableau d'une enveloppe (noms usuels d'abord). Un objet portant un
 * `id` est une ressource, pas une enveloppe : ses tableaux ne sont pas la liste (page détail).
 */
function findCollection(schema: Schema): Collection | undefined {
  if (schemaType(schema) === 'array') return { items: '$', item: resolveSchema(schema.items) }
  const props = properties(schema)
  const arrays = props.filter(([, s]) => schemaType(s) === 'array')
  const named = ITEMS_NAMES.map((n) => arrays.find(([k]) => k.toLowerCase() === n)).find(Boolean)
  const isResource = props.some(([k, s]) => k === 'id' && isScalar(s))
  const chosen = named ?? (isResource ? undefined : arrays[0])
  if (!chosen) return undefined
  const path = childPath('$', chosen[0])
  return path ? { items: path, item: resolveSchema(chosen[1]?.items) } : undefined
}

/** 6 premiers champs scalaires ; une image imbriquée (`images.small.url`) passe en tête s'il n'y en a pas. */
function columnsFor(item: Schema | undefined, context: string[]): Field[] {
  if (isScalar(item)) return [{ field: '$', label: 'Élément', format: 'text' }]
  if (schemaType(item) !== 'object') return [{ field: '$', label: 'Élément', format: 'json' }]
  const columns = scalarFields(item, '$', context)
  if (!columns.slice(0, MAX_COLUMNS).some((c) => c.format === 'image')) {
    const image = scalarFields(item, '$', context, 2).find((f) => f.format === 'image')
    if (image) columns.unshift({ ...image, label: 'Image' })
  }
  return columns.slice(0, MAX_COLUMNS)
}

function listPage(id: string, op: Op, collection: Collection, response: Schema): ListPage {
  const page: ListPage = {
    id,
    type: 'list',
    operation: op.key,
    items: collection.items,
    columns: columnsFor(collection.item, contextOf(op)),
  }
  const total = collection.items === '$' ? undefined : detectTotal(response)
  if (total) page.total = total
  const pagination = detectPagination(op.op, response)
  if (pagination) page.pagination = pagination
  return page
}

/**
 * Réponse sans aucun schéma JSON mais paginée par `limit`/`offset` (spec générée sans types, comme PokeAPI) : on
 * suppose l'enveloppe usuelle `{ count, next, results: [{ name, url }] }` des API REST paginées de cette façon.
 * Jamais quand un schéma JSON est déclaré, même opaque (référence circulaire) : rien n'est alors inventé.
 */
function untypedListPage(id: string, op: Op): ListPage | undefined {
  if (declaresJsonResponse(op.op.responses)) return undefined
  const pagination = detectPagination(op.op, undefined)
  if (pagination?.style !== 'offset') return undefined
  return {
    id,
    type: 'list',
    operation: op.key,
    items: '$.results',
    total: '$.count',
    pagination,
    columns: [
      { field: '$.name', label: 'Nom', format: 'text' },
      { field: '$.url', label: 'URL', format: 'link' },
    ],
  }
}

function detailPage(id: string, op: Op): DetailPage {
  let root = op.response
  let rootPath = '$'
  if (!isStructured(root) || schemaType(root) !== 'object') {
    return { id, type: 'detail', operation: op.key, sections: [rawSection()] }
  }
  const envelope = properties(root).find(
    ([k, s]) => ENVELOPE_NAMES.includes(k.toLowerCase()) && schemaType(s) === 'object' && properties(s).length > 0,
  )
  const envelopePath = envelope && childPath('$', envelope[0])
  if (envelope && envelopePath) [root, rootPath] = [envelope[1], envelopePath]

  const context = contextOf(op)
  const main: Field[] = scalarFields(root, rootPath, context).slice(0, MAX_MAIN_FIELDS)
  const sections: DetailPage['sections'] = []
  for (const [key, child] of properties(root)) {
    const path = childPath(rootPath, key)
    if (!path || !child || isScalar(child)) continue
    const nested = schemaType(child) === 'object' ? scalarFields(child, path, [...context, key], 1) : []
    if (nested.length > 0) sections.push({ label: humanize(key), fields: nested.slice(0, MAX_SECTION_FIELDS) })
    else main.push({ field: path, label: humanize(key), format: 'json' })
  }
  if (main.length > 0) sections.unshift({ label: 'Général', fields: main })
  for (const section of sections) section.fields = imagesFirst(section.fields)
  return { id, type: 'detail', operation: op.key, sections: sections.length > 0 ? sections : [rawSection()] }
}

function imagesFirst(fields: Field[]): Field[] {
  return [...fields.filter((f) => f.format === 'image'), ...fields.filter((f) => f.format !== 'image')]
}

function rawSection(): DetailPage['sections'][number] {
  return { label: 'Réponse', fields: [{ field: '$', label: 'Réponse', format: 'json' }] }
}

function inputFor(name: string, schema: Schema): FormPage['fields'][number]['input'] {
  const t = schemaType(schema)
  if (t === 'boolean') return 'checkbox'
  if (t === 'integer' || t === 'number') return 'number'
  if (Array.isArray(schema.enum) && schema.enum.length > 0) return 'select'
  if (formatFor(name, schema, []) === 'date' && schema.format) return 'date'
  if ((schema.maxLength ?? 0) > 200 || TEXTAREA_NAME.test(name)) return 'textarea'
  return 'text'
}

/** Page formulaire, ou `undefined` si le corps exige un fichier (aucun champ de saisie ne le permet). */
function formPage(id: string, op: Op): FormPage | undefined {
  const body = op.op.requestBody
  const schema = isRecord(body) && !('$ref' in body) ? contentSchema(body.content) : undefined
  const props = properties(schema)
  if (props.some(([, s]) => s?.format === 'binary' || s?.format === 'base64')) return undefined
  const required = new Set(schema?.required ?? [])
  const fields: FormPage['fields'] = []
  for (const [name, child] of props) {
    if (!child || !isScalar(child)) continue
    const input = inputFor(name, child)
    const field: FormPage['fields'][number] = { name, label: humanize(name), input, required: required.has(name) }
    if (input === 'select') field.options = (child.enum ?? []).map(String)
    fields.push(field)
  }
  return { id, type: 'form', operation: op.key, fields }
}

/** Lien liste → détail : `/x/{p}` (enfant direct) ou, pour `/x/search`, le détail frère `/x/{p}`. */
function linkToDetail(list: ListPage, listOp: Op, item: ListItem, details: Map<string, DetailPage>) {
  const base = listOp.path.replace(/\/+$/, '')
  const parent = base.slice(0, base.lastIndexOf('/'))
  for (const prefix of parent ? [base, parent] : [base]) {
    for (const [path, page] of details) {
      const rest = path.replace(/\/+$/, '')
      if (!rest.startsWith(`${prefix}/`)) continue
      const segment = rest.slice(prefix.length + 1)
      if (segment.includes('/') || !isParam(segment)) continue
      const param = segment.slice(1, -1)
      const field = item === NAMED_RESOURCE ? '$.name' : item && itemField(item, param)
      if (field) list.rowLink = { page: page.id, params: { [param]: field } }
      return
    }
  }
}

function itemField(item: Schema, param: string): string | undefined {
  const scalars = properties(item).filter(([, s]) => isScalar(s))
  for (const name of [param, 'id', 'name']) {
    const hit = scalars.find(([k]) => k === name)
    if (hit) return childPath('$', hit[0])
  }
  return undefined
}

// --- assemblage ----------------------------------------------------------------------------------

/**
 * Config `apivolt.json` utilisable telle quelle, déduite de la spec (aucun LLM). `specUrl` : adresse d'où la spec a
 * été téléchargée, pour résoudre un serveur relatif.
 */
export function buildDefaultConfig(spec: OpenApiDoc, name: string, opts: { specUrl?: URL } = {}): ApivoltConfig {
  const ops = prepareOperations(spec)
  const usedIds = new Set<string>()
  const uniqueId = (op: Op) => {
    const base = slug(`${op.method} ${op.segments.join(' ')}`) || slug(op.method)
    let id = base
    for (let n = 2; usedIds.has(id); n++) id = `${base}-${n}`
    usedIds.add(id)
    return id
  }

  const pages: Page[] = []
  const navCandidates: { page: Page; op: Op; label: string }[] = []
  const lists: { page: ListPage; op: Op; item: ListItem }[] = []
  const details = new Map<string, DetailPage>()
  const groupsWithList = new Set<string>()

  for (const op of ops) {
    const id = uniqueId(op)
    let page: Page | undefined
    if (op.method === 'GET') {
      const response = op.response
      const collection = !op.hasPathParam && isStructured(response) ? findCollection(response) : undefined
      if (collection && response) {
        page = listPage(id, op, collection, response)
        lists.push({ page, op, item: collection.item })
      } else if (!op.hasPathParam && !isStructured(response)) {
        page = untypedListPage(id, op)
        if (page) lists.push({ page, op, item: NAMED_RESOURCE })
      }
      if (!page) {
        page = detailPage(id, op)
        if (op.hasPathParam) details.set(op.path, page)
      }
      if (page.type === 'list') groupsWithList.add(op.group)
      if (!op.hasPathParam) navCandidates.push({ page, op, label: usableSummary(op) ?? pathLabel(op) })
    } else if (op.method === 'DELETE') {
      page = { id, type: 'action', operation: op.key, label: 'Supprimer', confirm: true }
    } else {
      page = formPage(id, op)
      const verb = op.method === 'POST' ? 'Créer' : 'Modifier'
      if (page && !op.hasPathParam) {
        navCandidates.push({ page, op, label: usableSummary(op) ?? `${verb} : ${pathLabel(op)}` })
      }
    }
    if (page) pages.push(page)
  }

  for (const { page, op, item } of lists) linkToDetail(page, op, item, details)

  return {
    version: CONFIG_VERSION,
    name,
    api: resolveApi(spec, opts.specUrl),
    auth: resolveAuth(spec),
    navigation: buildNavigation(navCandidates, groupsWithList),
    pages,
  }
}

/** Une entrée par liste, par détail sans paramètre et par formulaire d'un groupe sans liste ; par groupe puis chemin. */
function buildNavigation(
  candidates: { page: Page; op: Op; label: string }[],
  groupsWithList: Set<string>,
): ApivoltConfig['navigation'] {
  const groupOrder = new Map<string, number>()
  for (const c of candidates) if (!groupOrder.has(c.op.group)) groupOrder.set(c.op.group, groupOrder.size)
  return candidates
    .filter((c) => c.page.type !== 'form' || !groupsWithList.has(c.op.group))
    .sort(
      (a, b) =>
        groupOrder.get(a.op.group)! - groupOrder.get(b.op.group)! ||
        (a.op.path < b.op.path ? -1 : a.op.path > b.op.path ? 1 : 0),
    )
    .map((c) => ({ page: c.page.id, label: c.label }))
}
