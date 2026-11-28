# Apivolt — refonte : plan d'implémentation

> **Pour les agents :** sous-compétence REQUISE : superpowers:subagent-driven-development (recommandé) ou
> superpowers:executing-plans pour exécuter ce plan tâche par tâche. Les étapes utilisent des cases (`- [ ]`).

**Objectif :** remplacer le générateur de code d'Apivolt par une appli générique qui rend une interface utilisable à
partir d'une spec OpenAPI et d'un `apivolt.json`, retouchable en langage naturel, installable en local et publiable
en démo.

**Architecture :** un seul paquet npm. `src/shared` (schéma de config Zod, JSONPath restreint), `src/server` (Hono :
projets en fichiers, relais sécurisé, LLM, mode démo, CLI), `src/client` (React + Vite : moteur de rendu, écrans).
Le serveur sert le client compilé. Deux modes : `local` (défaut) et `demo`.

**Pile :** Node ≥ 22, TypeScript strict, Vite, React 19, Tailwind 3 + shadcn/ui, TanStack Query, Hono +
`@hono/node-server`, Zod 4, `@apidevtools/swagger-parser`, `swagger2openapi`, `undici`, `ipaddr.js`, `openai`,
`cheerio`, Vitest + Testing Library.

**Conception :** `docs/superpowers/specs/2026-11-28-apivolt-refonte-design.md` (à lire avant toute tâche).

## Contraintes globales

- Aucune exécution de contenu produit par le LLM ou présent dans une spec : pas d'`eval`, pas de `new Function`, pas
  de `dangerouslySetInnerHTML`, pas d'expression dans la config.
- Aucun secret dans le dépôt, les fichiers projet ou les journaux. Identifiants d'API cibles : navigateur seulement.
- Le LLM ne peut pas modifier `api` ni `auth` d'un `apivolt.json`.
- Le relais ne reçoit jamais d'URL libre : il construit l'URL depuis `api.baseUrl` + l'opération déclarée.
- Relais : délai 15 s, réponse ≤ 5 Mo, cookies ni transmis ni renvoyés.
- Mode local : écoute 127.0.0.1 (0.0.0.0 seulement si `APIVOLT_IN_DOCKER=1`), jeton obligatoire, contrôle `Host` et
  `Origin`.
- Mode démo : aucun appel LLM, aucune écriture serveur, liste blanche d'hôtes, refus des adresses privées.
- Textes de l'interface en français ; README en français et en anglais.
- Commits : messages courts, terminés par `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Travail sur la branche `refonte` ; `master` n'est touché qu'à la fusion finale. Le workflow CI reste désactivé
  sur GitHub jusqu'à la tâche 14.

## Points de vigilance (non couverts par la conception, testés dans les tâches indiquées)

1. **L'API cible renvoie une erreur, du non-JSON ou une réponse énorme** → message clair dans l'écran (statut + extrait),
   jamais d'écran blanc. Tests : tâche 5 (relais : 5 Mo, non-JSON), tâche 7 (affichage d'erreur).
2. **Spec très grosse ou à références circulaires** (Trefle : 9 400 lignes) → import sans blocage, config par défaut
   produite en moins de 2 s. Test : tâche 4.
3. **Paramètre de chemin contenant `/`, espace ou `..`** → encodé, ne change jamais le chemin appelé. Test : tâche 5.
4. **`apivolt.json` modifié à la main et invalide** → le projet s'ouvre sur une erreur lisible (chemin + message Zod),
   les autres projets restent utilisables. Tests : tâche 3 (store), tâche 7 (écran).
5. **Projet avec authentification sans identifiant saisi** → l'écran demande l'identifiant avant d'appeler, au lieu
   d'afficher un 401 brut. Test : tâche 7.

---

## Jalon 1 — socle local utilisable sans LLM

### Tâche 1 : remplacer la v1 par le squelette

**Fichiers :**
- Supprimer : `src/` (v1), `prisma/`, `types/`, `next.config.ts`, `components.json`, `postcss.config.mjs`,
  `tailwind.config.ts`, `docker-entrypoint.sh`, `Dockerfile`, `docker-compose.yml`, `ARCHITECTURE.md`, `WALKTHROUGH.md`,
  `AI_DEV_HISTORY.md`, `APIVOLT_PROMPTS.md`, `prompt-initial.txt`, `public/` (sauf `logo.png` → `src/client/public/`).
- Conserver hors de `src/` avant suppression (copie temporaire `v1-reprise/`, supprimée en tâche 11) :
  `src/components/ui/*`, `src/lib/openapi-minifier.ts`, `src/app/actions/crawl.ts`, `src/lib/utils.ts`.
- Créer : `package.json`, `tsconfig.json`, `tsconfig.server.json`, `vite.config.ts`, `vitest.config.ts`,
  `eslint.config.mjs`, `tailwind.config.ts`, `postcss.config.mjs`, `src/client/index.html`, `src/client/main.tsx`,
  `src/server/app.ts`, `tests/smoke.test.ts`.
- Modifier : `CLAUDE.md` (réécrit pour la nouvelle architecture, commandes ci-dessous), `.gitignore` (`dist/`,
  `apivolt-projects/`).

**Interfaces :**
- Produit : scripts `npm run dev` (Vite + serveur en parallèle), `build` (client → `dist/client`, serveur →
  `dist/server`), `test`, `lint`, `typecheck`. `package.json` : `"name": "apivolt"`, `"type": "module"`,
  `"bin": { "apivolt": "dist/server/cli.js" }`, `"engines": { "node": ">=22" }`.
- Produit : `createApp(options: ServerOptions): Hono` dans `src/server/app.ts` (route `GET /api/health` → `{ ok: true }`).

- [ ] **Étape 1 :** `git checkout -b refonte`, copier les fichiers à reprendre dans `v1-reprise/`, supprimer la v1.
- [ ] **Étape 2 :** écrire `tests/smoke.test.ts` : `createApp(testOptions())` répond 200 et `{ ok: true }` sur `/api/health`.
- [ ] **Étape 3 :** `npm test` → ÉCHEC (module absent).
- [ ] **Étape 4 :** créer la configuration et `createApp` ; Vite sert `src/client` avec proxy `/api` → serveur.
- [ ] **Étape 5 :** `npm test && npm run typecheck && npm run lint` → tout passe.
- [ ] **Étape 6 :** commit `refonte: squelette Vite + Hono, retrait de la v1`.

### Tâche 2 : schéma de configuration et JSONPath restreint

**Fichiers :** créer `src/shared/config-schema.ts`, `src/shared/json-path.ts` ; tests `tests/shared/config-schema.test.ts`,
`tests/shared/json-path.test.ts`.

**Interfaces :**
- Produit (`json-path.ts`) : `type JsonPath = string` ; `isValidPath(path: string): boolean` ;
  `evaluatePath(data: unknown, path: JsonPath): unknown` (une valeur) ; `evaluateAll(data: unknown, path: JsonPath): unknown[]`.
  Grammaire : `$`, `.clé`, `['clé']`, `[index]`, `[*]`. Rien d'autre (pas de filtre, pas de `..`).
- Produit (`config-schema.ts`) : `ApivoltConfigSchema` (Zod) et `type ApivoltConfig`, conformes à §5.2 :
  `version: 1`, `name`, `api: { baseUrl: string (URL http/https), serverVariables?: Record<string,string> }`,
  `auth: { type: 'none' } | { type: 'apiKey', in: 'header'|'query', name } | { type: 'bearer' } | { type: 'basic' }`,
  `navigation: { page, label, icon? }[]`, `pages: Page[]` avec union discriminée sur `type` (`list`, `detail`, `form`,
  `action`). `Field = { field: JsonPath, label: string, format: Format, badgeColors?: Record<string,string> }`,
  `Format = 'text'|'number'|'date'|'boolean'|'badge'|'image'|'link'|'json'|'code'`.
  `list` : `operation`, `items`, `total?`, `pagination?: { style: 'offset'|'page'|'cursor'|'nextUrl', ... }`,
  `columns: Field[]`, `rowLink?: { page, params: Record<string, JsonPath> }`, `sort?: { field, direction }`.
  `detail` : `operation`, `sections: { label, fields: Field[] }[]`. `form` : `operation`, `fields: { name, label,
  input: 'text'|'number'|'textarea'|'select'|'checkbox'|'date', required, options? }[]`. `action` : `operation`,
  `label`, `confirm: boolean` (forcé à `true` pour DELETE par le contrôle de cohérence).
  `operation` = chaîne `"MÉTHODE /chemin"`. Chaque chaîne de chemin est validée par `isValidPath`.
- Produit : `parseConfig(raw: unknown): { ok: true, config } | { ok: false, errors: string[] }` (erreurs au format
  `chemin.du.champ : message`).

- [ ] **Étape 1 :** tests JSONPath : `evaluatePath({a:{b:[1,2]}}, '$.a.b[1]') === 2` ; `evaluateAll({r:[{n:'x'},{n:'y'}]}, '$.r[*].n')`
  → `['x','y']` ; chemin absent → `undefined` ; `isValidPath('$..a')`, `isValidPath('$[?(@.x)]')`,
  `isValidPath('constructor')` → `false` ; accès à `__proto__` → `undefined`.
- [ ] **Étape 2 :** tests schéma : l'exemple PokeAPI de §5.2 passe ; `format: 'html'` rejeté avec un chemin d'erreur
  lisible ; `baseUrl: 'file:///etc'` rejeté ; champ inconnu rejeté (`.strict()`).
- [ ] **Étape 3 :** `npx vitest run tests/shared` → ÉCHEC.
- [ ] **Étape 4 :** implémenter (interpréteur JSONPath écrit à la main, `Object.hasOwn` pour chaque accès).
- [ ] **Étape 5 :** `npx vitest run tests/shared` → PASSE.
- [ ] **Étape 6 :** commit `shared: schéma apivolt.json et JSONPath restreint`.

### Tâche 3 : import de spec et projets en fichiers

**Fichiers :** créer `src/server/spec/import-spec.ts`, `src/server/projects/store.ts`, `src/shared/config-checks.ts` ;
tests `tests/server/import-spec.test.ts`, `tests/server/store.test.ts`, `tests/shared/config-checks.test.ts`.

**Interfaces :**
- Consomme : `parseConfig`, `ApivoltConfig` (tâche 2).
- Produit : `importSpec(raw: string | object): Promise<OpenApiDoc>` — JSON ou YAML, Swagger 2 converti par
  `swagger2openapi`, validé et **déréférencé** par swagger-parser (`dereference: { circular: 'ignore' }`), taille ≤ 5 Mo.
  `type OpenApiDoc` = `OpenAPIV3.Document` (types `openapi-types`).
- Produit : `listOperations(spec): { key: string /* "GET /pokemon" */, method, path, op }[]`.
- Produit : `checkConfigConsistency(config, spec): string[]` — opérations existantes, pages de `navigation` et
  `rowLink` existantes, `confirm` vrai pour toute action DELETE.
- Produit : `class ProjectStore(rootDir: string, opts: { readOnly: boolean })` avec
  `list(): Promise<ProjectSummary[]>` (`{ id, name, error?: string }`), `get(id): Promise<Project>`
  (`{ id, spec, config } ` ou lève `ProjectError` avec message lisible), `create(name, rawSpec, config): Promise<string>`
  (id = nom normalisé `[a-z0-9-]`, unique), `saveConfig(id, config): Promise<void>` (copie l'ancienne dans
  `history/<horodatage ISO sans ':'>.json`, garde les 50 dernières), `history(id): Promise<string[]>`,
  `restore(id, version): Promise<void>`. En lecture seule, toute écriture lève `ReadOnlyError`.

- [ ] **Étape 1 :** tests import : les quatre fichiers de `openapi-samples/` s'importent ; Trefle en moins de 2 s ;
  un Swagger 2 minimal devient OpenAPI 3 ; un texte non-spec lève une erreur lisible.
- [ ] **Étape 2 :** tests store (dossier temporaire) : création puis relecture ; `saveConfig` crée une entrée
  d'historique et `restore` revient en arrière ; id `../evil` normalisé, jamais hors de `rootDir` ;
  **`apivolt.json` invalide → `list()` renvoie ce projet avec `error` et les autres normalement** (vigilance 4) ;
  écriture en lecture seule → `ReadOnlyError`.
- [ ] **Étape 3 :** tests cohérence : opération inexistante, page de `rowLink` inexistante, DELETE sans confirmation
  → un message chacun.
- [ ] **Étape 4 :** lancer les tests → ÉCHEC ; implémenter ; relancer → PASSE.
- [ ] **Étape 5 :** commit `serveur: import de spec et projets en fichiers`.

### Tâche 4 : interface par défaut déterministe

**Fichiers :** créer `src/server/defaults/default-config.ts`, `src/server/defaults/pagination.ts` ;
test `tests/server/default-config.test.ts` (+ instantanés).

**Interfaces :**
- Consomme : `OpenApiDoc`, `listOperations`, `ApivoltConfig`, `checkConfigConsistency`.
- Produit : `buildDefaultConfig(spec: OpenApiDoc, name: string): ApivoltConfig` ;
  `detectPagination(op, responseSchema): ListPage['pagination'] | undefined`.

Règles (conception §5.3) : navigation par tag (sinon par premier segment du chemin) ; `GET` sans paramètre de chemin
renvoyant un tableau ou un objet avec une propriété tableau → `list` (`items` = `$` ou `$.<propriété>`) ; `GET` avec
paramètre de chemin → `detail`, relié depuis la liste si un champ de l'élément porte le nom du paramètre (ou `id`,
`name`) ; `POST/PUT/PATCH` → `form` (champs du schéma du corps) ; `DELETE` → `action` avec `confirm: true` ; colonnes =
6 premiers champs scalaires ; format par type/`format` OpenAPI (`date-time` → `date`, `uri` + nom contenant `image`,
`sprite`, `url` d'image → `image`, `boolean`, `integer|number`). Pagination : `limit`+`offset` → `offset`,
`page`(+`per_page|limit`) → `page`, `cursor` → `cursor`, propriété `next` de type URI → `nextUrl`. `api.baseUrl` =
premier `servers[].url`, variables résolues par leur `default` et recopiées dans `serverVariables`. `auth` déduit de
`components.securitySchemes` (premier schéma pris en charge, sinon `none`).

- [ ] **Étape 1 :** tests : pour chaque spec d'exemple, la config passe `parseConfig` **et**
  `checkConfigConsistency` renvoie `[]` ; instantané de la config. PokeAPI : page `list` sur `GET /api/v2/pokemon/`
  avec pagination `offset` ou `nextUrl` et `rowLink` vers le détail. Giphy : `auth.type === 'apiKey'`, `in: 'query'`.
  Trefle : `baseUrl` sans `{` ni `}`. Durée Trefle < 2 s (vigilance 2).
- [ ] **Étape 2 :** ÉCHEC → implémenter → PASSE (relire les instantanés avant de les accepter).
- [ ] **Étape 3 :** commit `serveur: interface par défaut déduite de la spec`.

### Tâche 5 : relais et garde réseau

**Fichiers :** créer `src/server/security/ip-guard.ts`, `src/server/relay/build-request.ts`, `src/server/relay/fetch.ts` ;
tests `tests/server/ip-guard.test.ts`, `tests/server/build-request.test.ts`, `tests/server/relay-fetch.test.ts`.

**Interfaces :**
- Consomme : `Project`, `listOperations`.
- Produit : `type RelayInput = { projectId: string, operation: string, pathParams?: Record<string,string>,
  query?: Record<string,string|string[]>, body?: unknown, credential?: string }` (schéma Zod `RelayInputSchema` dans
  `src/shared/relay.ts`, partagé avec le client).
- Produit : `buildRelayRequest(project: Project, input: RelayInput): { url: URL, method: string, headers: Headers,
  body?: string }` — refuse une opération absente de la spec ; n'accepte que les paramètres déclarés par l'opération ;
  chaque paramètre de chemin passe par `encodeURIComponent` puis l'URL finale doit commencer par `api.baseUrl` ;
  identifiant placé selon `config.auth` (`Authorization: Bearer`, `Basic`, en-tête ou query nommé).
- Produit : `isForbiddenAddress(ip: string): boolean` (bouclage, privé RFC 1918, lien-local, CGNAT 100.64/10, ULA
  fc00::/7, multicast, non spécifié, IPv4 mappé en IPv6 vérifié sur l'IPv4) ;
  `createGuardedDispatcher(opts: { blockPrivate: boolean }): undici.Agent` (le `connect.lookup` résout, vérifie,
  et connecte à l'adresse vérifiée).
- Produit : `relayFetch(req, opts: { blockPrivate: boolean, allowHosts?: string[] }): Promise<RelayResult>` avec
  `RelayResult = { status: number, contentType: string, body: unknown /* JSON parsé ou texte */, truncated: false }`
  ou `{ error: 'TOO_LARGE'|'TIMEOUT'|'FORBIDDEN_HOST'|'NETWORK', message: string }`. `redirect: 'manual'` : une
  redirection est renvoyée comme réponse 3xx, jamais suivie. Délai 15 s, plafond 5 Mo lu en flux, aucun `cookie`
  ni `set-cookie`.
- Produit : `fetchGuarded(url: URL, opts: { blockPrivate: boolean, timeoutMs: number, maxBytes: number }):
  Promise<{ status, contentType, text } | { error, message }>` — le téléchargement de bas niveau utilisé par
  `relayFetch` et par le crawl (tâche 11).

- [ ] **Étape 1 :** tests ip-guard : `127.0.0.1`, `10.1.2.3`, `172.20.0.1`, `192.168.1.1`, `169.254.169.254`,
  `100.64.0.1`, `::1`, `fd00::1`, `::ffff:127.0.0.1`, `0.0.0.0` → interdits ; `8.8.8.8`, `2606:4700::1111` → permis.
- [ ] **Étape 2 :** tests build-request : opération inconnue → erreur ; paramètre non déclaré ignoré ;
  **`name = '../admin'` ou `'a/b c'` → encodé, chemin final sous `baseUrl`** (vigilance 3) ; les quatre types d'auth.
- [ ] **Étape 3 :** tests relayFetch contre un serveur HTTP local de test (`blockPrivate: false` pour l'atteindre,
  puis `true` → `FORBIDDEN_HOST`) : réponse de 6 Mo → `TOO_LARGE` ; réponse texte → `body` texte ; 302 → renvoyé sans
  être suivi ; `set-cookie` absent ; hôte hors `allowHosts` → `FORBIDDEN_HOST` ; nom DNS résolu vers 127.0.0.1
  (`localtest.me` ou lookup simulé) → `FORBIDDEN_HOST` (vigilance 1).
- [ ] **Étape 4 :** ÉCHEC → implémenter → PASSE.
- [ ] **Étape 5 :** commit `serveur: relais avec garde réseau`.

### Tâche 6 : serveur local (routes, garde locale, CLI)

**Fichiers :** créer `src/server/options.ts`, `src/server/security/local-guard.ts`, `src/server/routes/projects.ts`,
`src/server/routes/relay.ts`, `src/server/cli.ts` ; modifier `src/server/app.ts` ; tests `tests/server/routes.test.ts`,
`tests/server/local-guard.test.ts`.

**Interfaces :**
- Produit : `type ServerOptions = { mode: 'local'|'demo', projectsDir: string, host: string, port: number,
  token?: string, allowHosts?: string[], llm?: LlmSettings }` ; `loadOptions(argv, env): ServerOptions`
  (`APIVOLT_MODE`, `APIVOLT_PORT` défaut 4317, `APIVOLT_IN_DOCKER`).
- Produit, routes JSON sous `/api` : `GET /projects`, `GET /projects/:id` (`{ spec, config }` ou `{ error }`),
  `POST /projects` (`{ name, spec: string }` → crée avec `buildDefaultConfig`), `PUT /projects/:id/config`
  (valide `parseConfig` + `checkConfigConsistency`, refuse un changement de `api`/`auth` si l'en-tête
  `X-Apivolt-Manual: 1` est absent), `GET /projects/:id/history`, `POST /projects/:id/restore`,
  `POST /relay` (`RelayInput` → `RelayResult`), `GET /mode` (`{ mode }`).
- Produit : `localGuard(token: string)` — accepte le jeton via `?token=` (pose un cookie `apivolt_token` `HttpOnly`,
  `SameSite=Strict`, puis redirige sans le paramètre) ou via ce cookie ; 401 sinon ; `Host` ∈ {`127.0.0.1:<port>`,
  `localhost:<port>`} sinon 421 ; `Origin`, s'il est présent, égal à `http://<Host>` sinon 403.
- Produit : CLI `apivolt [dossier] [--port n] [--no-open]` : génère un jeton (`crypto.randomBytes(24)` base64url),
  affiche et ouvre `http://127.0.0.1:<port>/?token=…`.

- [ ] **Étape 1 :** tests local-guard : sans jeton → 401 ; bon jeton → cookie posé ; `Host: evil.com` → 421 ;
  `Origin: https://evil.com` → 403.
- [ ] **Étape 2 :** tests routes (dossier temporaire, relais simulé) : création depuis `pokeapi.yml` puis lecture ;
  `PUT` d'une config incohérente → 400 avec messages ; `PUT` changeant `api.baseUrl` sans `X-Apivolt-Manual` → 400.
- [ ] **Étape 3 :** ÉCHEC → implémenter → PASSE.
- [ ] **Étape 4 :** vérification manuelle : `npm run build && node dist/server/cli.js ./tmp-projets` ouvre une page
  servie avec le jeton ; `curl http://127.0.0.1:4317/api/projects` → 401.
- [ ] **Étape 5 :** commit `serveur: routes, garde locale et CLI`.

### Tâche 7 : client — projets, moteur de rendu liste/détail, identifiants

**Fichiers :** créer `src/client/api.ts`, `src/client/credentials.ts`, `src/client/App.tsx`,
`src/client/pages/ProjectsPage.tsx`, `src/client/pages/ProjectPage.tsx`, `src/client/renderer/ListView.tsx`,
`src/client/renderer/DetailView.tsx`, `src/client/renderer/FieldValue.tsx`, `src/client/components/ui/*` (repris de
`v1-reprise/`) ; tests `tests/client/field-value.test.tsx`, `tests/client/list-view.test.tsx`,
`tests/client/project-page.test.tsx`.

**Interfaces :**
- Consomme : routes de la tâche 6, `ApivoltConfig`, `evaluatePath`, `RelayInputSchema`.
- Produit : `api.relay(input: RelayInput): Promise<RelayResult>` et fonctions par route ; hooks TanStack Query
  `useProjects`, `useProject(id)`, `useOperation(projectId, operation, params)`.
- Produit : `credentials.get(projectId)`, `credentials.set(projectId, value)`, `credentials.forget(projectId)`
  (`localStorage`, clé `apivolt:cred:<id>`).
- Produit : `<FieldValue value format badgeColors? />` — `image` : `<img>` seulement pour `http(s)`, `link` :
  `rel="noopener noreferrer"` et `http(s)` seulement, `json`/`code` : `<pre>` texte. Jamais de HTML injecté.

- [ ] **Étape 1 :** tests FieldValue : `javascript:alert(1)` en `link` ou `image` → rendu texte ; chaîne contenant
  `<script>` → affichée littéralement.
- [ ] **Étape 2 :** tests ListView (réponse simulée PokeAPI) : colonnes et libellés de la config ; clic sur une ligne
  → navigation vers le détail avec le bon paramètre ; **réponse `{ status: 500 }` ou `{ error: 'TOO_LARGE' }` →
  message avec statut et extrait** (vigilance 1).
- [ ] **Étape 3 :** tests ProjectPage : **projet `auth.type: 'bearer'` sans identifiant → formulaire de saisie, aucun
  appel au relais** (vigilance 5) ; **projet en erreur de config → message lisible** (vigilance 4).
- [ ] **Étape 4 :** ÉCHEC → implémenter (écran d'accueil : liste + import de fichier ; page projet : navigation
  latérale tirée de `config.navigation`) → PASSE.
- [ ] **Étape 5 :** vérification manuelle : import de `pokeapi.yml`, navigation liste → détail sur l'API réelle.
- [ ] **Étape 6 :** commit `client: moteur de rendu liste et détail`.

### Tâche 8 : client — pagination, formulaires, actions, réglages projet

**Fichiers :** créer `src/client/renderer/Pagination.tsx`, `src/client/renderer/next-url.ts`,
`src/client/renderer/FormView.tsx`, `src/client/renderer/ActionButton.tsx`, `src/client/pages/ProjectSettings.tsx` ;
tests `tests/client/next-url.test.ts`, `tests/client/form-view.test.tsx`, `tests/client/action-button.test.tsx`.

**Interfaces :**
- Produit : `nextUrlToQuery(nextUrl: string, baseUrl: string, operationPath: string): Record<string,string> | null`
  (null si l'URL ne correspond pas à l'opération : on n'affiche alors pas « suivant »).
- Produit : `ProjectSettings` — modifie `api.baseUrl`, `serverVariables` et `auth` via `PUT` avec
  `X-Apivolt-Manual: 1` ; un changement d'hôte appelle `credentials.forget`.

- [ ] **Étape 1 :** tests next-url : `https://pokeapi.co/api/v2/pokemon/?offset=20&limit=20` → `{offset:'20',limit:'20'}` ;
  URL d'un autre hôte ou d'un autre chemin → `null`.
- [ ] **Étape 2 :** tests FormView : champs obligatoires bloquent l'envoi ; envoi → `api.relay` avec le corps typé
  (nombres en nombres). Tests ActionButton : DELETE → boîte de confirmation, rien n'est envoyé si on annule.
- [ ] **Étape 3 :** ÉCHEC → implémenter → PASSE.
- [ ] **Étape 4 :** commit `client: pagination, formulaires, actions et réglages`.

## Jalon 2 — retouches et crawl par LLM

### Tâche 9 : réglages LLM et retouche côté serveur

**Fichiers :** créer `src/server/llm/settings.ts`, `src/server/llm/client.ts`, `src/server/llm/retouch.ts`,
`src/server/spec/minify.ts` (repris de `v1-reprise/openapi-minifier.ts`), `src/server/routes/llm.ts` ;
tests `tests/server/retouch.test.ts`, `tests/server/settings.test.ts`.

**Interfaces :**
- Produit : `type LlmSettings = { baseUrl?: string, apiKey?: string, model: string }` ; `loadLlmSettings(env, homeDir)`
  — priorité : `APIVOLT_LLM_BASE_URL` / `APIVOLT_LLM_API_KEY` / `APIVOLT_LLM_MODEL`, puis `~/.apivolt/settings.json` ;
  `undefined` si aucun modèle. Jamais renvoyé au client (la route `GET /api/llm/status` renvoie `{ available, model }`).
- Produit : `retouchConfig(args: { spec, config, instruction: string, page?: string }, llm: LlmCaller):
  Promise<{ ok: true, config: ApivoltConfig } | { ok: false, errors: string[] }>` avec
  `type LlmCaller = (messages: { role, content }[]) => Promise<string>` (injectable pour les tests).
  Prompt : schéma attendu (`z.toJSONSchema(ApivoltConfigSchema)`), spec réduite, config courante, consigne ; réponse
  JSON seule. Validation : `parseConfig` + `checkConfigConsistency` + **`api` et `auth` identiques à l'entrée** ;
  en cas d'échec, erreurs renvoyées au LLM, 2 nouvelles tentatives au plus.
- Produit : route `POST /api/projects/:id/retouch` (`{ instruction, page? }` → `{ config }` proposé, **non enregistré**) ;
  404 en mode démo.

- [ ] **Étape 1 :** tests avec `LlmCaller` simulé : réponse valide → `ok` ; réponse invalide puis valide → `ok` en 2
  appels ; 3 réponses invalides → `ok: false` avec erreurs ; **réponse qui change `api.baseUrl` ou `auth` → rejetée** ;
  texte entouré de ```json``` → accepté (extraction du bloc).
- [ ] **Étape 2 :** tests settings : variables d'environnement prioritaires ; fichier absent → `undefined`.
- [ ] **Étape 3 :** ÉCHEC → implémenter → PASSE.
- [ ] **Étape 4 :** vérification manuelle avec un vrai modèle (OpenRouter ou Ollama) sur PokeAPI :
  « affiche les sprites en grand » produit une config valide.
- [ ] **Étape 5 :** commit `serveur: retouches de configuration par LLM`.

### Tâche 10 : client — écran de retouche et historique

**Fichiers :** créer `src/client/pages/RetouchPanel.tsx`, `src/client/renderer/ConfigDiff.tsx`,
`src/client/pages/HistoryPanel.tsx` ; tests `tests/client/retouch-panel.test.tsx`.

**Interfaces :**
- Consomme : `POST /retouch`, `PUT /config`, `GET /history`, `POST /restore`.
- Produit : `<ConfigDiff before after />` (liste lisible des changements par page : colonnes ajoutées/retirées,
  formats, libellés, tri) et un aperçu rendu de la page concernée avec la config proposée ; réutilisé en tâche 13.

- [ ] **Étape 1 :** tests : proposition affichée avant/après ; « Appliquer » appelle `PUT /config` ; « Refuser » ne
  l'appelle pas ; erreur de retouche → message ; LLM indisponible → zone de saisie remplacée par l'explication de la
  configuration (`~/.apivolt/settings.json`).
- [ ] **Étape 2 :** ÉCHEC → implémenter → PASSE.
- [ ] **Étape 3 :** commit `client: retouches et historique`.

### Tâche 11 : spec depuis une documentation (crawl)

**Fichiers :** créer `src/server/llm/crawl.ts` (repris de `v1-reprise/crawl.ts`), route `POST /api/projects/from-docs` ;
supprimer `v1-reprise/` ; tests `tests/server/crawl.test.ts`.

**Interfaces :**
- Produit : `crawlDocs(url: string, fetchPage: (url) => Promise<{ html: string } | null>, limits = { pages: 20,
  chars: 80_000 }): Promise<string>` ; `specFromDocs(text, llm: LlmCaller): Promise<OpenApiDoc>` (passe par
  `importSpec`). En production, `fetchPage` s'appuie sur `fetchGuarded` (tâche 5) avec `blockPrivate: false` en local,
  `timeoutMs: 10_000`, `maxBytes: 2_000_000` ; seules les pages de même origine que l'URL de départ sont suivies.
- Route : 404 en mode démo.

- [ ] **Étape 1 :** tests : BFS limité à l'origine et au préfixe de chemin ; arrêt à 20 pages ; texte tronqué à 80 000
  caractères ; sortie LLM non-spec → erreur lisible.
- [ ] **Étape 2 :** ÉCHEC → implémenter → PASSE.
- [ ] **Étape 3 :** client : onglet « Depuis une documentation » dans l'import (URL → projet créé).
- [ ] **Étape 4 :** commit `crawl de documentation vers spec`.

## Jalon 3 — démo et livraison

### Tâche 12 : mode démo côté serveur et projets de démo

**Fichiers :** créer `demo/projects/pokeapi/{openapi.json,apivolt.json,retouches.json}`, idem `catapi`, `giphy` (retiré
si aucune route sans clé), `src/server/demo/demo-mode.ts`, `src/server/security/rate-limit.ts`,
`scripts/prepare-demo-retouches.ts` ; tests `tests/server/demo-mode.test.ts`.

**Interfaces :**
- Produit : `retouches.json` = `{ id, instruction, page, config: ApivoltConfig }[]` (3 à 5 par projet), généré par
  `scripts/prepare-demo-retouches.ts` avec un vrai LLM (exécuté une fois par l'auteur, résultat relu et commité).
- Produit : en mode démo, `ProjectStore` en lecture seule sur `demo/projects`, `allowHosts` = hôtes des `baseUrl`
  des projets, `blockPrivate: true`, routes LLM et écritures → 404/403, `GET /api/projects/:id/retouches`.
- Produit : `rateLimit({ windowMs: 60_000, max: 60 })` par IP (`X-Real-IP` posé par nginx, sinon adresse socket).
- Mode démo : aucun jeton, mais `Host` doit valoir `APIVOLT_PUBLIC_HOST`.

- [ ] **Étape 1 :** tests : `PUT /config` → 403 ; `POST /retouch` → 404 ; relais vers un hôte hors liste → `FORBIDDEN_HOST` ;
  61ᵉ requête de la minute → 429 ; chaque `retouches.json` passe `parseConfig` + `checkConfigConsistency`.
- [ ] **Étape 2 :** ÉCHEC → implémenter → PASSE.
- [ ] **Étape 3 :** commit `démo: mode démo serveur et projets embarqués`.

### Tâche 13 : client — retouches préparées et bandeau

**Fichiers :** créer `src/client/demo/PreparedRetouches.tsx`, `src/client/demo/DemoBanner.tsx`,
`src/client/demo/local-config.ts` ; tests `tests/client/prepared-retouches.test.tsx`.

**Interfaces :**
- Consomme : `ConfigDiff` (tâche 10), `GET /retouches`, `GET /api/mode` (tâche 6).
- Produit : `local-config` : config courante du projet de démo en `sessionStorage` (`apivolt:demo:<id>`), avec
  `apply(config)`, `undo()`, `reset()`.

- [ ] **Étape 1 :** tests : choisir une consigne → avant/après ; « Appliquer » change le rendu sans requête d'écriture ;
  « Annuler » et « Revenir à l'origine » ; aucune zone de saisie libre ; bandeau avec lien vers le dépôt.
- [ ] **Étape 2 :** ÉCHEC → implémenter → PASSE.
- [ ] **Étape 3 :** commit `démo: retouches préparées dans le navigateur`.

### Tâche 14 : livraison (Docker, CI, README, paquet)

**Fichiers :** créer `Dockerfile`, `.dockerignore`, `.github/workflows/ci.yml` (remplace `docker-ci.yml`),
`deploy/docker-compose.demo.yml`, `README.md` (FR) et `README.en.md` ; modifier `CLAUDE.md`.

**Interfaces :**
- Image : `node:22-slim`, multi-étapes, utilisateur non-root, `APIVOLT_IN_DOCKER=1`, `EXPOSE 4317`, démarre
  `node dist/server/cli.js /data --no-open`. Le mode démo copie `demo/projects`.
- `deploy/docker-compose.demo.yml` : `APIVOLT_MODE=demo`, `APIVOLT_PUBLIC_HOST=apivolt.thognard.net`,
  `ports: ["127.0.0.1:3000:4317"]` (vhost nginx existant), `read_only: true`, `tmpfs: /tmp`, `cap_drop: [ALL]`,
  `security_opt: [no-new-privileges:true]`, aucune variable secrète.
- CI : sur push/PR → `npm ci`, lint, typecheck, test, build. Sur étiquette `v*` → image `drangoht/apivolt:<version>`
  et `:latest`, publication npm (`NPM_TOKEN`), déploiement SSH de la démo. Rien n'est déployé sur un simple push.

- [ ] **Étape 1 :** `docker build -t apivolt:test .` puis `docker run --rm -p 127.0.0.1:4317:4317 apivolt:test` →
  URL avec jeton dans les journaux, page accessible ; idem en `APIVOLT_MODE=demo` → les 2 ou 3 projets de démo.
- [ ] **Étape 2 :** `npm pack` puis `npx ./apivolt-*.tgz ./tmp` → l'appli s'ouvre.
- [ ] **Étape 3 :** README : installation (`npx apivolt`, Docker local avec `-p 127.0.0.1:…` et
  `--add-host=host.docker.internal:host-gateway`), réglages LLM, sécurité (jeton, identifiants dans le navigateur).
- [ ] **Étape 4 :** commit `livraison: image, CI et documentation`.
- [ ] **Étape 5 (par l'auteur, hors agent) :** fusionner `refonte` dans `master` ; supprimer les anciennes étiquettes
  `drangoht/apivolt` sur Docker Hub ; réactiver le workflow ; étiqueter `v2.0.0` ; vérifier la démo en ligne
  (`/api/projects` répond, relais vers `127.0.0.1` refusé) ; remettre Apivolt dans `portail-thognard`
  (`src/data/sites.ts`) ; rendre le dépôt public.
