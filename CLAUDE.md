# CLAUDE.md

Guide pour Claude Code sur ce dépôt.

## Commandes

```bash
npm run dev         # serveur Hono (127.0.0.1:8787 ou APIVOLT_PORT) + Vite (5173, proxy /api qui ajoute le jeton de dev)
npm run build       # client -> dist/client, serveur + shared -> dist/server et dist/shared
npm test            # Vitest (projets : node pour shared/server, jsdom pour client)
npm run lint        # ESLint
npm run typecheck   # tsc client/tests puis tsc serveur

npx vitest run tests/server/xxx.test.ts   # un seul fichier
```

## Architecture

**Apivolt** : application générique pilotée par une spec (OpenAPI -> `apivolt.json` -> interface), un seul paquet npm.
Conception de référence : `docs/superpowers/specs/2026-11-28-apivolt-refonte-design.md`.

- `src/shared/` : types et schémas Zod partagés client/serveur.
- `src/server/` : Hono + `@hono/node-server` (`app.ts` : `createApp(options)`, `options.ts` : `ServerOptions`).
- `src/client/` : React 19 + Vite + Tailwind 3 (racine Vite ; `public/` pour les statiques).
- `tests/` : miroir des sources (`tests/shared`, `tests/server`, `tests/client`). Les `*.test.tsx` tournent sous jsdom.
- `v1-reprise/` : pièces de la v1 à reprendre (UI shadcn, minifier, crawl) ; supprimé en tâche 11.

## Conventions

- Imports relatifs avec extension `.js` (serveur en NodeNext) ; TypeScript strict.
- Aucune exécution de contenu venant d'un LLM ou d'une spec (`eval`, `new Function`, `dangerouslySetInnerHTML` interdits).
- Aucun secret dans le dépôt, les projets ou les journaux. Textes d'interface en français.
- Mode local : 127.0.0.1, jeton, contrôle `Host`/`Origin`. Mode démo : pas de LLM, pas d'écriture.
- Travail sur la branche `refonte` ; ne pas pousser.
