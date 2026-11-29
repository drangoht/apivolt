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

docker build -t apivolt:test .            # image node:22-slim multi-étapes, non-root, VOLUME /data, port 4317
                                          # (CMD sans dossier : APIVOLT_PROJECTS_DIR=/data en local, ignorée en démo)
npm pack --dry-run                        # contenu du paquet (champ `files` : dist, demo, README*)
```

## Livraison

- `Dockerfile` / `.dockerignore` : image `drangoht/apivolt`. `deploy/docker-compose.demo.yml` + `deploy/nginx-apivolt.conf.example` :
  démo publique (mode démo, `127.0.0.1:3000`, nginx pose `X-Real-IP`).
- `.github/workflows/ci.yml` : push/PR = lint, typecheck, test, build ; étiquette `v*` = image Docker Hub, `npm publish`,
  déploiement SSH de la démo (secrets : DOCKERHUB_*, NPM_TOKEN, SSH_*). `npm publish` lance build + tests (`prepublishOnly`).
- Avant d'étiqueter `vX.Y.Z` : version de `package.json` = X.Y.Z (`npm publish` publie cette version) ; le job de déploiement
  suppose `docker-compose.demo.yml` déjà présent dans `SSH_DEPLOY_PATH` sur le serveur (le copier depuis `deploy/`).
- `README.md` (FR) et `README.en.md` : à tenir synchrones.

## Architecture

**Apivolt** : application générique pilotée par une spec (OpenAPI -> `apivolt.json` -> interface), un seul paquet npm.
Conception de référence : `docs/superpowers/specs/2026-11-28-apivolt-refonte-design.md`.

- `src/shared/` : types et schémas Zod partagés client/serveur.
- `src/server/` : Hono + `@hono/node-server` (`app.ts` : `createApp(options)`, `options.ts` : `ServerOptions`).
- `src/client/` : React 19 + Vite + Tailwind 3 (racine Vite ; `public/` pour les statiques).
- `tests/` : miroir des sources (`tests/shared`, `tests/server`, `tests/client`). Les `*.test.tsx` tournent sous jsdom.

## Conventions

- Imports relatifs avec extension `.js` (serveur en NodeNext) ; TypeScript strict.
- Aucune exécution de contenu venant d'un LLM ou d'une spec (`eval`, `new Function`, `dangerouslySetInnerHTML` interdits).
- Aucun secret dans le dépôt, les projets ou les journaux. Textes d'interface en français.
- Mode local : 127.0.0.1, jeton, contrôle `Host`/`Origin`. Mode démo : pas de LLM, pas d'écriture.
- Travail sur la branche `refonte` ; ne pas pousser.
