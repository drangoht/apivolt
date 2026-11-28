# Apivolt — refonte : une interface qui tourne, pilotée par la spec

Date : 2026-11-28 · Statut : relu, à valider par l'auteur

## 1. Intention

Apivolt v1 générait par LLM une application Next.js complète à partir d'une spec OpenAPI, puis l'exécutait sur le
serveur pour l'aperçu. Cette architecture a produit des failles critiques (exécution de code arbitraire par n'importe
quel inscrit, proxy sans authentification, SSRF, secrets dans le dépôt), une charge intenable sur un petit VPS et un
code généré jamais vérifié. L'instance est arrêtée depuis le 2026-11-28.

La refonte change le produit : **on pointe Apivolt sur une API et on obtient une interface qui tourne et dont on se
sert** pour consulter et manipuler cette API, sans jamais voir de code. On l'ajuste en langage naturel (« sur la
liste des conteneurs, montre le statut en pastille et trie par CPU »).

Trois usages, dans cet ordre :
1. **Outil personnel** : l'auteur l'utilise sur des API publiques, puis sur ses propres API locales (DrangWatch, n8n…).
2. **Vitrine** : une démo publique sur thognard.net, listée dans le portail.
3. **Produit pour d'autres** : chacun l'installe chez soi en une commande, avec son LLM et ses identifiants.

## 2. Objectifs, non-objectifs, anti-objectifs

**Objectifs**
- Une appli générique qui rend une interface (listes, fiches, formulaires, actions) à partir d'une spec OpenAPI et
  d'une configuration JSON.
- Une interface **par défaut sans LLM**, déduite de la spec de façon déterministe.
- Des **retouches en langage naturel** : le LLM ne produit qu'une nouvelle configuration, validée avant application.
- La production d'une spec à partir d'une URL de documentation (crawl), reprise de la v1 et sécurisée.
- Installation en une commande (`npx apivolt` et `docker run`), mono-utilisateur, sans compte.
- Une démo publique sans compte et sans coût LLM.

**Non-objectifs (v1 de la refonte)**
- Générer ou exporter une application autonome sous forme de code.
- Comptes, multi-utilisateur, hébergement des projets d'autres personnes.
- OAuth2 (flux d'autorisation), GraphQL, WebSockets, API non décrites par OpenAPI 3.x / Swagger 2.
- Tableaux de bord graphiques avancés (on garde la porte ouverte dans le schéma de config, voir §5.2).

**Anti-objectifs (échec même si « ça marche »)**
- Exécuter, sous quelque forme que ce soit, du code produit par le LLM (pas d'`eval`, pas de HTML brut injecté, pas
  d'expressions JavaScript dans la config).
- Un serveur hébergé qui enregistre les identifiants d'API de quelqu'un.
- Une démo publique qui coûte des appels LLM ou qui peut joindre un hôte arbitraire.
- Un serveur local joignable par une page web malveillante ouverte dans le navigateur de l'utilisateur.

## 3. Contraintes

- Démo hébergée sur le VPS existant (2 vCPU, 3,8 Go, nginx + certbot en frontal, conteneur publié sur 127.0.0.1).
- Aucun secret dans le dépôt ; le dépôt redeviendra public à la fin de la refonte.
- Le workflow GitHub « Docker CI / CD » est désactivé : il ne sera réactivé qu'avec le nouveau déploiement de la démo.
- Coût LLM toujours à la charge de l'utilisateur (sa clé, ou un modèle local).

## 4. Approches envisagées

| | Approche | Pour | Contre |
|---|---|---|---|
| A | Alléger l'appli Next.js 16 actuelle (retirer génération, aperçu, comptes, Prisma) | Réutilise beaucoup, CI et Docker existants | Serveur Next lourd pour un outil local, `npx` pénible, restes de l'ancienne architecture |
| **B** | **Repartir proprement dans le même dépôt : React (Vite) + petit serveur Node (Hono)** | Léger, installable en une commande, on ne garde que du code compris ; démo = même build en mode « démo » | Réécriture plus importante au départ |
| C | S'appuyer sur react-admin ou Refine configuré par le LLM | Écrans CRUD aboutis tout de suite | Suppose des API CRUD régulières ; retouches bornées par le cadre ; cœur du produit chez un tiers |

**Choix : B**, retenu par l'auteur. Le cœur du produit (spec + config → interface) doit nous appartenir et accepter
des API quelconques ; le reste de la v1 se récupère par copie.

## 5. Conception

### 5.1 Architecture

```
navigateur ── Appli React (Vite, TS, Tailwind, shadcn/ui)
   │             ├─ moteur de rendu : spec + apivolt.json → écrans
   │             └─ identifiants des API cibles (stockage local du navigateur)
   ▼
serveur Node (Hono, Zod) ── un seul processus
   ├─ /relay      : appelle l'API cible pour le navigateur (contourne CORS), garde-fous §5.5
   ├─ /llm        : retouches de config, spec depuis documentation (désactivé en démo)
   ├─ /projects   : lecture/écriture des fichiers projet (lecture seule en démo)
   └─ sert l'appli React compilée
```

Un seul paquet, trois dossiers : `src/client`, `src/server`, `src/shared` (schéma de config Zod et types partagés par
le client et le serveur). Node 22 LTS, Vitest pour les tests.

Deux modes, choisis au lancement (`APIVOLT_MODE=local|demo`, `local` par défaut) :

| | local | demo |
|---|---|---|
| Projets | lecture/écriture dans le dossier de travail | lecture seule côté serveur, embarqués dans l'image ; retouches préparées appliquées dans le navigateur (§5.7) |
| LLM | oui (clé ou modèle local de l'utilisateur) | non |
| Relais | toute destination, y compris réseau privé | liste blanche des hôtes des projets de démo |
| Écoute | 127.0.0.1 uniquement, jeton de session | derrière nginx, limite de débit par IP |

### 5.2 Fichiers projet

Un projet = un dossier, versionnable dans Git :

```
apivolt-projects/
  pokeapi/
    openapi.json        spec normalisée (OpenAPI 3.x ; Swagger 2 converti à l'import)
    apivolt.json        configuration de l'interface (schéma Zod versionné, champ "version")
    history/            versions précédentes de apivolt.json (annuler une retouche)
```

`npx apivolt [dossier]` utilise `./apivolt-projects` par défaut. Aucun secret dans ces fichiers.

Esquisse du schéma `apivolt.json` (le schéma Zod de `src/shared` fait foi) :

```jsonc
{
  "version": 1,
  "name": "PokeAPI",
  "api": { "baseUrl": "https://pokeapi.co/api/v2" },
  "auth": { "type": "none" },            // none | apiKey (header|query + nom) | bearer | basic
  "navigation": [{ "page": "pokemon", "label": "Pokémon", "icon": "list" }],
  "pages": [
    {
      "id": "pokemon", "type": "list", "operation": "GET /pokemon",
      "items": "$.results", "total": "$.count",
      "pagination": { "style": "offset", "limit": "limit", "offset": "offset" },
      "columns": [{ "field": "$.name", "label": "Nom", "format": "text" }],
      "rowLink": { "page": "pokemon-detail", "params": { "name": "$.name" } }
    },
    { "id": "pokemon-detail", "type": "detail", "operation": "GET /pokemon/{name}",
      "sections": [{ "label": "Profil", "fields": [{ "field": "$.sprites.front_default", "format": "image" }] }] }
  ]
}
```

- Types de page : `list`, `detail`, `form` (POST/PUT/PATCH, champs déduits du schéma du corps), `action` (bouton
  déclenchant une opération, confirmation obligatoire pour DELETE). Un type `dashboard` pourra être ajouté plus tard.
- Formats d'affichage : liste fermée (`text`, `number`, `date`, `boolean`, `badge` avec table valeur → couleur,
  `image`, `link`, `json`, `code`). Aucun HTML, aucune expression exécutable.
- Les chemins vers les données utilisent un sous-ensemble restreint de JSONPath (accès par clé, index, `[*]`),
  évalué par un petit interpréteur maison, jamais par `eval`.

### 5.3 Interface par défaut (sans LLM)

Générateur déterministe, testé unitairement, appliqué à l'import d'une spec :
- regroupement des pages par tag OpenAPI (navigation) ;
- `GET` sans paramètre de chemin dont la réponse est un tableau, ou un objet contenant un tableau → page `list`
  (détection de la pagination par noms usuels : `limit/offset`, `page/per_page`, `cursor`, `next`) ;
- `GET` avec paramètre de chemin → page `detail`, liée depuis la liste quand un champ correspond ;
- `POST/PUT/PATCH` → page `form` ; `DELETE` → `action` avec confirmation ;
- colonnes : les 5 à 6 premiers champs scalaires, formats déduits du type et du `format` OpenAPI.

Le résultat doit être utilisable tel quel sur les quatre specs de `openapi-samples/` (critère de réussite), au sens
suivant *(choix de conception)* : tests automatisés (instantanés de la config produite + rendu sur réponses simulées)
pour les quatre ; vérification manuelle en conditions réelles pour PokeAPI et The Cat API seulement, Giphy et Trefle
exigeant une clé.

### 5.4 Retouches par le LLM

- Entrée : spec réduite (réutiliser `openapi-minifier`), configuration courante, consigne de l'utilisateur, schéma
  attendu.
- Sortie : la configuration complète au format JSON, validée par Zod et par des contrôles de cohérence (opérations
  existantes dans la spec, pages référencées existantes). Si elle est invalide, les erreurs sont renvoyées au LLM, deux
  nouvelles tentatives au plus, puis échec expliqué à l'utilisateur.
- **Le LLM ne peut pas modifier `api` ni `auth`** (hôte, type d'authentification) : une consigne cachée dans une
  spec ou une page de documentation crawlée pourrait sinon envoyer les identifiants de l'utilisateur vers un hôte
  tiers. Toute sortie qui change ces champs est rejetée. Ils ne se modifient qu'à la main, dans les réglages du
  projet, et un changement d'hôte efface les identifiants enregistrés pour ce projet. *(Choix de conception.)*
- L'utilisateur voit les changements (avant / après) et accepte ou refuse ; l'ancienne version va dans `history/`.
- Fournisseurs : toute API compatible OpenAI (OpenAI, OpenRouter, Ollama local). Clé et modèle dans les variables
  d'environnement ou un fichier de réglages de l'utilisateur (`~/.apivolt/settings.json`), lus par le serveur local ;
  jamais dans les fichiers projet ni dans le navigateur.
- Les consignes par endpoint de la v1 deviennent des retouches ciblées sur une page.

### 5.5 Le relais et la sécurité

Le relais reçoit `{ projet, opération, paramètres, en-têtes d'authentification }` et construit lui-même l'URL depuis
`api.baseUrl` et la spec : le navigateur ne peut pas lui faire appeler une URL libre.

Garde-fous communs aux deux modes :
- seuls l'hôte de `api.baseUrl` du projet et les méthodes de l'opération déclarée sont acceptés ;
- délai maximal 15 s, réponse maximale 5 Mo, aucun cookie transmis ni renvoyé, en-têtes de réponse filtrés ;
- identifiants reçus avec chaque requête, utilisés le temps de l'appel, jamais journalisés ni enregistrés.

Mode démo, en plus :
- liste blanche figée des hôtes des projets embarqués ;
- résolution DNS puis refus de toute adresse privée, de bouclage, lien-local, CGNAT, multicast (IPv4 et IPv6), et
  connexion à l'adresse vérifiée (pas de seconde résolution) ; redirections refusées ;
- limite de débit par IP ; conteneur non-root, système de fichiers en lecture seule, aucun secret dans l'environnement.

Mode local, en plus :
- écoute sur 127.0.0.1 uniquement ;
- jeton aléatoire généré au lancement, affiché dans l'URL d'ouverture puis gardé dans un cookie `HttpOnly`,
  `SameSite=Strict` ; toute requête sans jeton est refusée ;
- vérification des en-têtes `Host` et `Origin` (contre le DNS rebinding et les pages web malveillantes).

Pagination par URL absolue (`next` renvoyé par l'API, comme PokeAPI) : le client la décompose en paramètres de la
même opération ; le relais n'accepte jamais d'URL libre. Les variables de serveur OpenAPI (`{defaultHost}`) sont
résolues avec leur valeur par défaut, modifiable dans les réglages du projet.

**Mode local sous Docker** *(choix de conception)* : `npx apivolt` est l'installation locale de référence. L'image
Docker reste utilisable en local : dans le conteneur, le serveur écoute sur 0.0.0.0, la documentation impose
`-p 127.0.0.1:3000:3000`, la vérification `Host` accepte `localhost` / `127.0.0.1`, et les API de la machine hôte se
joignent par `host.docker.internal` (ajouté via `--add-host=host.docker.internal:host-gateway` sous Linux). Le jeton
reste obligatoire et l'URL d'ouverture est affichée dans les journaux du conteneur.

Le crawl de documentation suit les mêmes règles (en démo il est désactivé ; en local il peut joindre le réseau privé).

### 5.6 Identifiants des API cibles

Stockés dans le stockage local du navigateur, par projet, avec un bouton « oublier ». Le fichier `apivolt.json` décrit
seulement le type d'authentification et le nom du paramètre, jamais la valeur.

### 5.7 Démo publique

- Même image que le mode local, lancée avec `APIVOLT_MODE=demo`, sur le port 127.0.0.1 du VPS déjà utilisé par
  Apivolt, derrière le vhost nginx existant.
- Projets embarqués : PokeAPI, The Cat API, Giphy (specs de `openapi-samples/`), chacun avec une configuration déjà
  retouchée pour montrer ce que permettent les consignes en langage naturel. Les API qui exigent une clé (Giphy, The
  Cat API pour certaines routes) n'apparaissent dans la démo que pour leurs routes sans clé ; à défaut, le projet est
  retiré de la démo.
- **Retouches préparées** (décidé par l'auteur) : chaque projet de démo propose 3 à 5 consignes en langage naturel
  (« affiche les sprites en grand », « trie par poids »…), chacune associée à une configuration résultat calculée à
  l'avance avec un vrai LLM et embarquée dans l'image. Le visiteur choisit une consigne, voit l'avant / après avec le
  même écran de comparaison que le mode local, peut l'appliquer, l'annuler ou revenir à l'origine. Les modifications
  ne vivent que dans son navigateur ; aucun appel LLM, aucune écriture côté serveur. Saisie libre de consigne
  absente en démo (remplacée par la liste et par un lien « installez-le pour écrire les vôtres »).
- Bandeau « Démo — installez Apivolt chez vous » avec lien vers le dépôt et la commande d'installation.
- Remis dans le portail thognard.net (`src/data/sites.ts`) une fois en ligne.

### 5.8 Ce qu'on reprend de la v1

Par copie, en relisant chaque fichier : composants `src/components/ui/`, `openapi-parser` (swagger-parser),
`openapi-minifier`, la logique de crawl (`crawl.ts`, à recâbler sur le relais sécurisé), l'idée de l'écran des endpoints.
Tout le reste disparaît de `master` (historique Git conservé) : génération, aperçu, proxy, comptes, Prisma, middleware.

### 5.9 Livraison

- Paquet npm `apivolt` (`npx apivolt`) et image Docker `drangoht/apivolt` (nouvelles étiquettes ; supprimer les
  anciennes de Docker Hub, qui contiennent la v1).
- CI GitHub : lint, tests, build ; publication de l'image et déploiement de la démo seulement sur étiquette de version.
- README d'installation en français et en anglais ; dépôt rendu public à la fin.

## 6. Critères de réussite

1. `npx apivolt` puis import d'une des specs d'exemple → interface par défaut utilisable sans LLM.
2. Une retouche en langage naturel modifie l'interface comme demandé, ou échoue proprement sans casser la config.
3. L'auteur branche une API locale (DrangWatch ou n8n) en mode local et s'en sert.
4. La démo publique tourne sur le VPS, sans compte, sans clé LLM, sans pouvoir joindre un hôte hors liste blanche
   (tests automatisés du relais : adresses privées, redirections, DNS rebinding, hôte hors projet).

## 7. Laissé au constructeur

Mise en page et design visuel, bibliothèque de routage côté client, gestion du cache des requêtes (TanStack Query
conseillé), détail des heuristiques de pagination, découpage des tâches et ordre de livraison, format exact du
fichier de réglages utilisateur.
