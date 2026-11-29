# Apivolt

[English version](README.en.md)

Apivolt transforme la spec OpenAPI (ou Swagger) d'une API en interface que l'on utilise : listes, fiches, formulaires,
recherche. Chaque projet est décrit par un fichier `apivolt.json` ; on le retouche en langage naturel (« mets les
résultats en cartes », « masque la colonne id ») et chaque retouche est versionnée, donc annulable.

La spec s'importe depuis un fichier JSON ou YAML, depuis son URL (téléchargée par le serveur Apivolt, redirections
comprises ; une adresse de serveur relative dans la spec est résolue par rapport à cette URL), ou se fait rédiger par
le LLM à partir des pages d'une documentation.

Démo en ligne (lecture seule, sans LLM) : https://apivolt.thognard.net

## Installation

Node 22 ou plus récent :

```bash
npx apivolt              # projets dans ./apivolt-projects
npx apivolt ./mes-projets --port 4400
```

L'adresse avec le jeton de session s'affiche dans le terminal (`http://127.0.0.1:4317/?token=…`) et s'ouvre dans le
navigateur ; `--no-open` désactive l'ouverture. Le jeton change à chaque lancement.

### Docker (local)

```bash
docker run --rm -p 127.0.0.1:4317:4317 -v apivolt-data:/data \
  --add-host=host.docker.internal:host-gateway drangoht/apivolt
```

L'adresse avec le jeton est dans les journaux du conteneur. Le `127.0.0.1:` devant le port est important : il garde
l'interface hors du réseau. Pour atteindre une API qui tourne sur votre machine, utilisez
`http://host.docker.internal:<port>` comme adresse de l'API (et non `localhost`, qui désigne le conteneur).
Les projets sont rangés dans `/data` (variable `APIVOLT_PROJECTS_DIR` de l'image, utilisée en mode local quand aucun
dossier n'est passé en argument).

## Réglage du LLM (retouches)

Sans modèle configuré, tout fonctionne sauf les retouches en langage naturel. Le service doit être compatible avec
l'API OpenAI. Variables d'environnement :

| Variable | Rôle |
| --- | --- |
| `APIVOLT_LLM_MODEL` | nom du modèle (obligatoire pour activer les retouches) |
| `APIVOLT_LLM_BASE_URL` | URL du service (défaut : OpenAI) |
| `APIVOLT_LLM_API_KEY` | clé d'API |
| `APIVOLT_LLM_TIMEOUT` | délai d'un appel au modèle, en secondes (défaut : 120 ; de 10 à 3600). Le budget total d'une retouche en vaut 1,5 fois |

Ou le fichier `~/.apivolt/settings.json` (les variables l'emportent, champ par champ ; champs `baseUrl`, `apiKey`,
`model`, `timeoutSeconds`) :

```json
{ "model": "gpt-4o-mini", "apiKey": "<votre clé>" }
```

Exemples :

```bash
# OpenAI
APIVOLT_LLM_MODEL=gpt-4o-mini APIVOLT_LLM_API_KEY=<clé> npx apivolt
# OpenRouter
APIVOLT_LLM_BASE_URL=https://openrouter.ai/api/v1 APIVOLT_LLM_MODEL=<modèle> APIVOLT_LLM_API_KEY=<clé> npx apivolt
# Ollama (local, pas de clé)
APIVOLT_LLM_BASE_URL=http://127.0.0.1:11434/v1 APIVOLT_LLM_MODEL=<modèle> npx apivolt
```

Avec Docker, passez les mêmes variables avec `-e`. Ollama sur la machine hôte :
`http://host.docker.internal:11434/v1`.

**Modèle local (LM Studio, Ollama…)** : une retouche envoie la spec, la configuration et les consignes, soit souvent
10 000 tokens ou plus. Chargez le modèle avec un contexte d'au moins 32 768 tokens (LM Studio : réglage *Context
Length* du modèle, 4 096 par défaut ; Ollama : `num_ctx`), sinon l'appel est refusé (« Le contexte du modèle est trop
petit… »). Un modèle lent, ou qui déborde de la mémoire de la carte graphique, peut demander un délai plus long :

```json
{ "baseUrl": "http://127.0.0.1:1234/v1", "model": "<modèle>", "timeoutSeconds": 600 }
```

## Sécurité

- **Jeton de session** : en mode local, chaque requête doit le présenter. Le serveur écoute sur `127.0.0.1` (sur
  `0.0.0.0` seulement dans Docker, où le port doit être publié avec `127.0.0.1:`), et contrôle les en-têtes `Host` et
  `Origin`.
- **Identifiants de l'API cible** (clés, jetons) : saisis dans le navigateur et gardés par lui ; ils ne sont écrits ni
  dans les fichiers du projet, ni dans l'historique, ni dans les journaux. Les appels passent par un relais du serveur
  qui construit l'adresse à partir de l'API déclarée et de l'opération demandée (jamais d'adresse libre), avec un délai de
  15 s, une réponse limitée à 5 Mo, et sans cookies.
- **LLM** : il reçoit la spec, la config et votre demande, et son résultat est validé. Il ne peut pas modifier `api` (hôte) ni
  `auth` (type d'authentification) : un changement de ces champs est refusé. Rien de ce qu'il produit n'est exécuté.
- **Mode démo** (`APIVOLT_MODE=demo`) : aucun appel LLM, aucune écriture, hôtes d'API en liste blanche, adresses privées
  refusées, hôte public vérifié.

## Fichiers d'un projet

```
apivolt-projects/<projet>/
  openapi.json   la spec importée (normalisée en OpenAPI 3)
  apivolt.json   la config de l'interface (api, auth, pages, colonnes, formulaires…)
  history/       versions précédentes de apivolt.json (50 dernières)
```

## Démo publique

`deploy/docker-compose.demo.yml` (mode démo, port lié à `127.0.0.1`, système de fichiers en lecture seule) et
`deploy/nginx-apivolt.conf.example` (vhost avec `X-Real-IP`). Variables propres au mode démo : `APIVOLT_PUBLIC_HOST`,
`APIVOLT_TRUST_PROXY=1`, `APIVOLT_DEMO_DIR`.

## Développement

```bash
npm ci
npm run dev        # serveur (127.0.0.1:8787) + Vite (5173)
npm test           # Vitest
npm run lint
npm run typecheck
npm run build      # dist/client, dist/server, dist/shared
```

Conception : `docs/superpowers/specs/2026-11-28-apivolt-refonte-design.md`.

## Licence

MIT, voir [LICENSE](LICENSE).
