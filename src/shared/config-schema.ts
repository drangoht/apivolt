import { z } from 'zod'
import { isValidPath, type JsonPath } from './json-path.js'

export const CONFIG_VERSION = 1

const jsonPath = z.string().refine(isValidPath, {
  message: "JSONPath invalide (sous-ensemble : $, .clé, ['clé'], [index], [*])",
})
const operation = z.string().regex(/^(GET|POST|PUT|PATCH|DELETE) \/\S*$/, {
  message: 'attendu : "MÉTHODE /chemin" (GET, POST, PUT, PATCH, DELETE)',
})
const id = z.string().min(1)

export const FORMATS = ['text', 'number', 'date', 'boolean', 'badge', 'image', 'link', 'json', 'code'] as const
export const FormatSchema = z.enum(FORMATS)
export type Format = z.infer<typeof FormatSchema>

export const FieldSchema = z.strictObject({
  field: jsonPath,
  label: z.string(),
  format: FormatSchema,
  badgeColors: z.record(z.string(), z.string()).optional(),
})
export type Field = z.infer<typeof FieldSchema>

const PaginationSchema = z.discriminatedUnion('style', [
  z.strictObject({ style: z.literal('offset'), limit: z.string().min(1), offset: z.string().min(1) }),
  z.strictObject({ style: z.literal('page'), page: z.string().min(1), perPage: z.string().min(1).optional() }),
  z.strictObject({ style: z.literal('cursor'), cursor: z.string().min(1), nextCursor: jsonPath }),
  z.strictObject({ style: z.literal('nextUrl'), next: jsonPath }),
])

const ListPageSchema = z.strictObject({
  id,
  type: z.literal('list'),
  operation,
  items: jsonPath,
  total: jsonPath.optional(),
  pagination: PaginationSchema.optional(),
  columns: z.array(FieldSchema),
  rowLink: z.strictObject({ page: id, params: z.record(z.string(), jsonPath) }).optional(),
  sort: z.strictObject({ field: jsonPath, direction: z.enum(['asc', 'desc']) }).optional(),
})

const DetailPageSchema = z.strictObject({
  id,
  type: z.literal('detail'),
  operation,
  sections: z.array(z.strictObject({ label: z.string(), fields: z.array(FieldSchema) })),
})

export const FORM_INPUTS = ['text', 'number', 'textarea', 'select', 'checkbox', 'date'] as const

const FormPageSchema = z.strictObject({
  id,
  type: z.literal('form'),
  operation,
  fields: z.array(
    z.strictObject({
      name: z.string().min(1),
      label: z.string(),
      input: z.enum(FORM_INPUTS),
      required: z.boolean(),
      options: z.array(z.string()).optional(),
    }),
  ),
})

const ActionPageSchema = z.strictObject({
  id,
  type: z.literal('action'),
  operation,
  label: z.string(),
  confirm: z.boolean(),
})

export const PageSchema = z.discriminatedUnion('type', [
  ListPageSchema,
  DetailPageSchema,
  FormPageSchema,
  ActionPageSchema,
])
export type Page = z.infer<typeof PageSchema>
export type ListPage = z.infer<typeof ListPageSchema>
export type DetailPage = z.infer<typeof DetailPageSchema>
export type FormPage = z.infer<typeof FormPageSchema>
export type ActionPage = z.infer<typeof ActionPageSchema>

export const AuthSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('none') }),
  z.strictObject({ type: z.literal('apiKey'), in: z.enum(['header', 'query']), name: z.string().min(1) }),
  z.strictObject({ type: z.literal('bearer') }),
  z.strictObject({ type: z.literal('basic') }),
])
export type Auth = z.infer<typeof AuthSchema>

export const ApivoltConfigSchema = z.strictObject({
  version: z.literal(CONFIG_VERSION),
  name: z.string().min(1),
  api: z.strictObject({
    baseUrl: z.url({ protocol: /^https?$/, message: 'URL http ou https attendue' }),
    serverVariables: z.record(z.string(), z.string()).optional(),
  }),
  auth: AuthSchema,
  navigation: z.array(z.strictObject({ page: id, label: z.string(), icon: z.string().optional() })),
  pages: z.array(PageSchema),
})
export type ApivoltConfig = z.infer<typeof ApivoltConfigSchema>
export type { JsonPath }

export type ParseConfigResult = { ok: true; config: ApivoltConfig } | { ok: false; errors: string[] }

/** Valide une configuration brute ; erreurs au format `chemin.du.champ : message`. */
export function parseConfig(raw: unknown): ParseConfigResult {
  const result = ApivoltConfigSchema.safeParse(raw)
  if (result.success) return { ok: true, config: result.data }
  return {
    ok: false,
    errors: result.error.issues.map((issue) => `${issue.path.join('.') || '(racine)'} : ${issue.message}`),
  }
}
