# Intégration Playwright — collecte des sites rendus en JavaScript

Date : 2026-12-13 · Branche : `main` · Node.js **v24.18.0**
Étape 1 du sprint « Playwright + MinIO + PDF ». **Seule l'étape 1 est livrée.**
Aucun commit, aucun push, aucune migration, `backend/.env` intact.

---

## 1. Ce qui change

| Avant | Après |
|---|---|
| `WebService.fetch()` était le seul chemin WEB | un **routeur** choisit HTTP ou navigateur |
| une SPA renvoyait `[]` sans erreur | la collecte remonte le motif et la provenance |
| aucune détection « HTML insuffisant » | détection des indices de rendu JavaScript |
| aucune protection SSRF possible dans un navigateur | interception de **toutes** les requêtes + redirections résolues en amont |
| aucune mesure de rendu | durée, liens, requêtes bloquées et échecs journalisés |

Les connecteurs RSS, API et PDF ne changent pas. Le connecteur HTTP garde son
comportement (mêmes sélecteurs, mêmes troncatures, même empreinte).

---

## 2. Fichiers

### Créés

| Fichier | Rôle |
|---|---|
| `backend/src/common/browser-safety.ts` | garde SSRF appelée pour chaque requête du navigateur |
| `backend/src/collection-engine/connectors/html-extract.ts` | sélecteurs, texte, empreinte et détection JavaScript **partagés** HTTP/navigateur |
| `backend/src/collection-engine/connectors/browser.service.ts` | cycle de vie Chromium, budget, concurrence, défilement, extraction |
| `backend/src/collection-engine/connectors/source-router.service.ts` | mode `AUTO` / `HTTP_ONLY` / `BROWSER`, provenance |
| `backend/src/collection-engine/connectors/__tests__/fixtures-server.ts` | serveur de fixtures local (SPA, scroll, virtualisation, pagination, refus) |
| `backend/src/collection-engine/connectors/__tests__/browser-connector.spec.ts` | 20 tests du connecteur et du routeur (CH-1A : + SPA React, SPA Vue, page vide, échec de lancement Chromium) |
| `backend/scripts/validate-browser.ts` | validation contrôlée sur sites publics + mesures |
| `backend/scripts/probe-browser.ts` | diagnostic du DOM pendant le défilement |
| `backend/scripts/probe-redirect.ts` | preuve du comportement de Playwright sur les redirections |

### Modifiés

| Fichier | Modification |
|---|---|
| `backend/src/collection-engine/connectors/web.service.ts` | extraction déléguée à `html-extract.ts`, nouvelle méthode `fetchHttpDiagnostics()`, `fetchArticleText()` public |
| `backend/src/collection-engine/collection.manager.ts` | dispatch WEB via le routeur, provenance dans `RawItem.metadata`, budget ouvert par run |
| `backend/src/collection-engine/collection-engine.module.ts` | providers `BrowserSafety`, `BrowserService`, `SourceRouter` |
| `backend/src/collection-engine/__tests__/collection-manager-dedup.spec.ts` | constructeur à 7 arguments (routeur factice) |
| `backend/src/common/__tests__/http-politeness.spec.ts` | délai Jest relevé à 20 s (résolution DNS réelle de `example.com`) |
| `backend/package.json`, `backend/package-lock.json` | `playwright` **1.61.0** exact |

### Dépendance installée

```bash
cd backend && PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm install --save-exact playwright@1.61.0
```

| Champ | Valeur |
|---|---|
| Version | **1.61.0** (exacte, sans `^`) |
| Licence | Apache-2.0 |
| Moteurs | `node >=18` |
| Dépendance transitive | `playwright-core@1.61.0` |
| Navigateur | **aucun téléchargement** : réutilise `~/.cache/ms-playwright/chromium-1228` |
| Version observée au lancement | Chromium **149.0.7827.55** |

---

## 3. Architecture

```
CollectionPlanSource.metadata.renderingMode  (AUTO | HTTP_ONLY | BROWSER)
        │
CollectionManager.runCollectionPlan()
        │  sourceRouter.startRun()  ← un budget par run
        ▼
SourceRouter.fetchWebSource(url, mode)
        │
        ├─ 1. WebService.fetchHttpDiagnostics(url)
        │       → items, HTML brut, signaux JavaScript, texte visible
        │
        ├─ HTTP_ONLY ............................. rendu = HTTP
        ├─ AUTO + contenu suffisant .............. rendu = HTTP
        ├─ AUTO + aucun signal JavaScript ........ rendu = HTTP
        ├─ navigateur désactivé / budget épuisé .. rendu = HTTP + motif
        ▼
        └─ BrowserService
              ├─ fetchIndex(url)  : liens de l'index (défilement, pagination)
              └─ fetchHtml(article): HTML rendu (ou HTTP d'abord en AUTO)
                     ↓
        items { title, url, content, publishedAt, contentHash }
        provenance { connector, requested_mode, rendering, reason, browser }
                     ↓
        KeywordFilter → RawItem.metadata.provenance → Processing → Qualification
```

### Décision `AUTO`

Le navigateur s'ouvre seulement si **les quatre** conditions sont vraies :

1. la requête HTTP a réussi — `401`, `403`, `404`, `429` et les erreurs réseau
   **ne déclenchent jamais** le navigateur (un refus d'accès n'est pas un
   problème de rendu) ;
2. la collecte HTTP est insuffisante : moins de **2** articles ou moins de
   **500** caractères de contenu ;
3. le HTML contient un indice de rendu : `__NEXT_DATA__`, `__NUXT__`,
   `type="module"`, `ng-version`, `data-reactroot`, conteneur `#root`/`#app`/
   `#__next` vide, `noscript` invitant à activer JavaScript, ou **DOM presque
   vide avec du script** ;
4. le budget du run le permet.

`HTTP_ONLY` interdit le navigateur même sur une SPA. `BROWSER` le force, mais
robots.txt, cadence et garde SSRF restent appliqués.

### Empreinte identique

`contentHashFor(title, url)` est la fonction **unique** utilisée par les deux
chemins. Une page déjà collectée en HTTP n'est pas dupliquée quand le navigateur
la revoit (test 12).

---

## 4. Sécurité du mode navigateur

### 4.1 Découverte déterminante : Playwright ne route pas les redirections

Mesure reproductible (`backend/scripts/probe-redirect.ts`) sur une page qui
répond `302 Location: http://169.254.169.254/latest/meta-data/` :

```
continue → requêtes routées [ LOCAL/redirect-private ]
           événements      [ LOCAL/redirect-private, http://169.254.169.254/… ]
```

La cible de la redirection **n'atteint jamais** `context.route`. Avec un simple
`route.continue()`, Chromium suivrait la redirection et contacterait
l'adresse interne : la protection SSRF du navigateur serait un trompe-l'œil.

### 4.2 Mesure retenue

1. **Aucune redirection n'est suivie par le navigateur.** Chaque requête est
   exécutée par le routeur avec `route.fetch({ maxRedirects: 0 })`. Toute
   réponse `3xx` est refusée (`route.abort`), comptée et journalisée.
2. **Les redirections légitimes sont résolues avant navigation** :
   `resolveRedirects()` suit la chaîne saut par saut (6 au maximum) et valide
   chaque cible avec `BrowserSafety` avant d'ouvrir la page sur l'URL finale.
3. **Toutes les requêtes sont validées** : URL initiale, cadres, images,
   scripts, CSS, XHR, `fetch` de la page. Refus si schéma autre que `http:`/
   `https:` (donc `file:`, `data:`, `blob:`, `ws:`, `wss:`), hôte interne,
   adresse privée/loopback/link-local/CGNAT/multicast, ou corps annoncé trop
   grand.
4. **Service Workers bloqués** (`serviceWorkers: 'block'`) : ils échappent par
   conception à l'interception de route.
5. **WebSockets refusés** (`page.routeWebSocket`) puis fermés avant connexion.
6. **Téléchargements refusés** (`acceptDownloads: false`) et annulés.
7. **robots.txt + cadence par hôte** avant chaque navigation, y compris pour
   les articles.
8. **Budget et plafonds** : pages simultanées, pages par run, délai de
   navigation, budget global.

### 4.3 Risque résiduel documenté

Chromium résout les noms d'hôtes lui-même. La garde valide le DNS au moment de
la requête, mais un **DNS rebinding** entre cette validation et la connexion TCP
reste possible. Atténuations en place : contexte neuf par page, aucune
réutilisation de profil, aucune session conservée. Une parade complète
demanderait un résolveur contrôlé (`--host-resolver-rules` + proxy local),
hors périmètre de cette étape.

---

## 5. Ressources et performance

| Réglage | Valeur par défaut | Variable |
|---|---:|---|
| Navigateur activé | `true` | `COLLECT_BROWSER_ENABLED` |
| Pages simultanées | **1** | `COLLECT_BROWSER_MAX_PAGES` |
| Pages par run (index + articles) | 4 | `COLLECT_BROWSER_MAX_PAGES_PER_RUN` |
| Articles par index | 10 | `COLLECT_BROWSER_MAX_ARTICLES` |
| Liens par index | 20 | `COLLECT_BROWSER_MAX_LINKS` |
| Délai de navigation | 20 000 ms | `COLLECT_BROWSER_NAV_TIMEOUT_MS` |
| Attente réseau au repos | 5 000 ms | `COLLECT_BROWSER_SETTLE_MS` |
| Budget navigateur par run | 90 000 ms | `COLLECT_BROWSER_BUDGET_MS` |
| Défilements par page | 10 | `COLLECT_BROWSER_SCROLL_STEPS` |
| Pause entre défilements | 400 ms | `COLLECT_BROWSER_SCROLL_DELAY_MS` |
| Observation minimale d'une page | 2 500 ms | `COLLECT_BROWSER_MIN_BROWSE_MS` |
| Pages d'index suivies | 1 | `COLLECT_BROWSER_INDEX_PAGES` |
| Taille maximale d'une réponse | 20 Mo | `COLLECT_BROWSER_MAX_RESPONSE_BYTES` |
| Cadence par hôte | 1 000 ms | `COLLECT_MIN_HOST_DELAY_MS` |
| Seuil « contenu suffisant » (articles) | 2 | `COLLECT_AUTO_MIN_ARTICLES` |
| Seuil « contenu suffisant » (caractères) | 500 | `COLLECT_AUTO_MIN_CONTENT_CHARS` |

Le budget navigateur est ouvert **une fois par collecte**
(`SourceRouter.startRun()`) : une source ne peut pas consommer seule l'ensemble
des pages autorisées pour un run.

**Mesures réelles** (machine 4 cœurs, Chromium réutilisé depuis le cache) :

| Scénario | Durée | Mémoire |
|---|---|---|
| SPA de fixture, index + 3 articles | 3,9 s | — |
| Fixture paginée (2 pages d'index) | 5,4 s | — |
| `quotes.toscrape.com/js/` (rendu navigateur, 1 lien) | 52,1 s au total, dont 27,3 s de navigateur | Chromium **+340 Mo** RSS |
| `react.dev/` (HTTP suffisant, 20 articles) | 153 s | aucun navigateur |

Après chaque exécution, `ps` ne montre **aucun** processus `ms-playwright`
résiduel.

---

## 6. Tests

### 6.1 Suite complète

```
cd backend && npx nest build && npx jest --runInBand
→ 55 suites, 449 tests, 449 réussis
```

Les 16 nouveaux tests sont dans
`backend/src/collection-engine/connectors/__tests__/browser-connector.spec.ts`.
Ils utilisent un vrai Chromium et un serveur de fixtures local, jamais le réseau
externe.

| # | Cas | Résultat attendu | État |
|---|---|---|---|
| 1 | HTML statique | HTTP seul, aucun navigateur lancé | ✅ |
| 2 | SPA (contenu injecté à 300 ms) | bascule `AUTO` → `BROWSER` | ✅ |
| 3 | Contenu injecté après 2 s | collecté | ✅ |
| 4 | Infinite scroll | 9 liens sur 3 lots | ✅ |
| 5 | Liste virtualisée | éléments retirés du DOM quand on défile, tous collectés | ✅ |
| 6 | Pagination dynamique | 2 pages d'index, 6 liens | ✅ |
| 7 | Délai de navigation | erreur remontée, page fermée | ✅ |
| 8 | Site inaccessible | erreur isolée, aucune page ouverte | ✅ |
| 9 | Redirection vers `169.254.169.254` | bloquée | ✅ |
| 10 | Sous-ressource vers `10.0.0.1` / métadonnées cloud | requêtes avortées, page collectée | ✅ |
| 11 | Concurrence | 1 page à la fois, 0 page active après | ✅ |
| 12 | Empreinte HTTP = empreinte navigateur | identiques | ✅ |
| 13 | `HTTP_ONLY` sur SPA | aucun navigateur | ✅ |
| 14 | HTTP 403 | pas de bascule navigateur | ✅ |
| 15 | robots.txt interdisant l'URL | refus avant chargement | ✅ |
| 16 | `close()` | navigateur arrêté, 0 page active | ✅ |

### 6.2 Validation réelle contrôlée

`backend/scripts/validate-browser.ts` utilise le **code de production** :
robots.txt, cadence, budget et garde SSRF actifs.

| Site | Rendu | Articles | Durée | Observation |
|---|---|---:|---:|---|
| `https://quotes.toscrape.com/js/` | BROWSER | 1 | 52,1 s | contenu rendu par JavaScript ; page sans liste d'articles réelle |
| `https://react.dev/` | HTTP | 20 | 153 s | contenu statique suffisant : navigateur **non** ouvert |
| `https://news.ycombinator.com/` | — | 0 | 5,6 s | robots.txt illisible → collecte **refusée** (comportement prudent) |

---

## 7. Limites connues

1. **`quotes.toscrape.com/js/` ne fournit qu'un lien.** Cette page n'expose pas
   de liste d'articles ; le test prouve le basculement, pas la qualité
   d'extraction d'un site de presse. Aucun site de presse n'a été validé.
2. **Détection JavaScript heuristique.** Une page construite par un script en
   ligne, avec un DOM déjà rempli et plus de 1 000 caractères visibles, ne
   déclenche pas le navigateur. C'est volontaire : ouvrir Chromium partout coûte
   trop cher.
3. **`WebService` usurpe toujours l'agent Chrome 120** (constat F4 de l'audit).
   Non modifié dans cette étape pour ne pas changer le comportement des sources
   existantes.
4. **Collecte synchrone dans la requête HTTP** (constat F9). `react.dev` prend
   153 s : la requête `POST /collection-plans/:id/run` reste ouverte tout ce
   temps. Un passage en tâche de fond sera nécessaire.
5. **`route.fetch` pour chaque sous-ressource** ajoute de la latence et ignore
   le cache du navigateur. C'est le prix de la garantie « aucune redirection
   non validée ».
6. **DNS rebinding** : atténué, non éliminé (§4.3).
7. **Pas d'interface** : `renderingMode` se règle dans
   `CollectionPlanSource.metadata` (`{"renderingMode": "AUTO"}`). Aucun écran ne
   l'expose encore.

---

## 8. Utilisation

Aucune migration n'est nécessaire : le mode vit dans le JSON existant.

```json
{ "renderingMode": "AUTO" }
```

Valeurs acceptées : `AUTO` (défaut), `HTTP_ONLY`, `BROWSER`. Toute autre valeur
retombe sur `AUTO`. La décision réelle est enregistrée pour chaque document dans
`RawItem.metadata.provenance` :

```json
{
  "connector": "WEB",
  "requested_mode": "AUTO",
  "rendering": "BROWSER",
  "reason": "JS_RENDER_REQUIRED",
  "javascript_signals": ["empty_app_mount"],
  "browser": { "links": 12, "articles": 10, "failures": 0, "blocked_requests": 0, "duration_ms": 8421 }
}
```

---

## 9. CH-1 — Ingestion externe normalisée et comptes connectés (sans MCP)

Aucun connecteur MCP externe ni serveur MCP : l'architecture reste hybride,
le moteur natif est le cœur du système et la couche de normalisation unique
(URL canonique, hash d'idempotence scopé source, date de collecte,
métadonnées de traçabilité) reste obligatoire avant l'entrée dans le
pipeline. Les outils externes n'accèdent jamais directement à PostgreSQL.

### Endpoints

| Route | Auth | Rôle |
|---|---|---|
| `POST /collection-engine/ingest` | Jeton de compte connecté (`X-VeilleAI-Token` ou `Authorization: Bearer`) | Pousse un lot d'éléments normalisés (n8n/webhook, relais Feedly `FEEDLY_RELAY`, relais Google Alerts `GOOGLE_ALERTS_RELAY`) vers une source de plan |
| `POST /collection-engine/hexabot/action` | JWT utilisateur | Adaptateur Hexabot complémentaire : `run_collection`, `list_raw_items`, `ingest_items` — aucune logique d'analyse/qualification hors VeilleAI |
| `GET/POST /collection-engine/connected-accounts` | JWT utilisateur | Liste/crée les comptes connectés (jeton retourné une seule fois) |
| `PATCH /collection-engine/connected-accounts/:id` | JWT utilisateur | Active/désactive (révocation) |
| `POST /collection-engine/connected-accounts/:id/rotate-token` | JWT utilisateur | Régénère le jeton d'ingestion |
| `DELETE /collection-engine/connected-accounts/:id` | JWT utilisateur | Supprime le compte et son jeton |

Corps d'ingestion : `{ "source_id": "...", "correlation_id": "...", "items": [{ "url", "title", "content", "published_at", "external_id", "metadata" }] }`
(max 200 items, 2 Mio de contenu par item). Réponse : compteurs
`created / duplicates / updated / failed` — la déduplication réutilise
l'unicité `(project_id, hash)` existante.

### Sécurité des comptes connectés

- Jeton préfixé `va_ing_`, stocké uniquement sous forme de hash SHA-256 ;
  comparaison à temps constant ; compte inactif = push refusé.
- Secret optionnel chiffré au repos (AES-256-GCM, `VEILLE_SECRETS_MASTER_KEY`,
  fail-closed en production) via `common/source-secrets`.
- Journal minimal : compteur d'ingestions + horodatage, aucun contenu d'item.
- Modèle Prisma `ConnectedAccount` + migration additive
  `20261229120000_connected_accounts`.

### CH-3/CH-4 — Persistance des uploads

Le dossier d'atterrissage temporaire Multer est configurable via
`UPLOAD_TEMP_DIR` (défaut `./uploads/pdfs`) : c'est un transit avant scan,
extraction et persistance définitive via `StorageService` (local pérenne ou
MinIO), jamais le stockage de référence. Il est nettoyé au démarrage.
